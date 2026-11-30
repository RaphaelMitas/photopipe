import CoreImage
import CoreML
import Foundation
import Testing

@testable import PhotopipeCoreKit

private let full = CGRect(x: 0, y: 0, width: 6000, height: 4000)

private func grid(_ boxes: [CGRect]) -> Fill.Grid {
    var grid = Fill.Grid(width: 600, height: 400)
    for box in boxes {
        for row in Int(box.minY)..<Int(box.maxY) {
            for column in Int(box.minX)..<Int(box.maxX) { grid.cells[row * 600 + column] = true }
        }
    }
    return grid
}

private func kept(_ id: String, _ box: CGRect) -> (removal: Removal, hole: Fill.Grid) {
    (
        Removal(id: id, patch: String(repeating: "a", count: 64), x: 0, y: 0, width: 1, height: 1),
        grid([box])
    )
}

@Test func thingsFarApartAreFilledSeparatelyAndThingsCloseTogetherAsOne() throws {
    let far = try Fill.plan(
        picked: grid([
            CGRect(x: 40, y: 40, width: 20, height: 20), CGRect(x: 500, y: 300, width: 20, height: 20),
        ]),
        kept: [], full: full)
    #expect(far.groups.count == 2)

    let close = try Fill.plan(
        picked: grid([
            CGRect(x: 40, y: 40, width: 20, height: 20), CGRect(x: 90, y: 40, width: 20, height: 20),
        ]),
        kept: [], full: full)
    #expect(close.groups.count == 1, "no fill may borrow from something that is being removed")
}

@Test func aSelectionThatReachesIntoARemovalReplacesItAndOneThatDoesNotLeavesItAlone() throws {
    let picked = grid([CGRect(x: 100, y: 100, width: 30, height: 30)])

    let reached = try Fill.plan(
        picked: picked, kept: [kept("old", CGRect(x: 120, y: 120, width: 40, height: 40))],
        full: full)
    #expect(reached.groups.map { $0.replaces.map(\.id) } == [["old"]])
    #expect(reached.groups[0].hole.cells[150 * 600 + 150], "the old hole is filled again")

    let apart = try Fill.plan(
        picked: picked, kept: [kept("old", CGRect(x: 400, y: 300, width: 40, height: 40))],
        full: full)
    #expect(apart.groups.map(\.replaces.count) == [0])
}

@Test func aFillIsRefusedWhenItCannotBeDoneWell() {
    #expect(throws: Fill.FillError.nothingToRemove) {
        try Fill.plan(picked: grid([]), kept: [], full: full)
    }
    #expect(throws: Fill.FillError.tooLarge) {
        try Fill.plan(
            picked: grid([CGRect(x: 20, y: 20, width: 500, height: 350)]), kept: [], full: full)
    }
    let many = (0..<12).map { CGRect(x: 60 + ($0 % 4) * 150, y: 60 + ($0 / 4) * 130, width: 8, height: 8) }
    #expect(throws: Fill.FillError.tooManyParts) {
        try Fill.plan(picked: grid(many), kept: [], full: full)
    }
}

private func box(around point: Mask.Point) -> CGRect {
    CGRect(x: point.x * 1200 - 40, y: (1 - point.y) * 800 - 50, width: 80, height: 100)
}

private func pinkJPEG(_ name: String, in dir: URL) throws -> URL {
    let jpg = dir.appendingPathComponent(name)
    try FileManager.default.createDirectory(
        at: jpg.deletingLastPathComponent(), withIntermediateDirectories: true)
    let pink = CIImage(color: CIColor(red: 0.8, green: 0.2, blue: 0.2))
        .cropped(to: CGRect(x: 0, y: 0, width: 1200, height: 800))
    try CIContext().writeJPEGRepresentation(
        of: pink, to: jpg, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
    return jpg
}

private let pickingABox: Masker.Segment = { photo, _, points in
    let picked = points.first.map(box) ?? .zero
    return CIImage(color: .white).cropped(to: picked).composited(over: CIImage(color: .black))
        .cropped(to: photo.extent)
}

private func fillModel() async throws -> URL {
    try await MLModel.compileModel(
        at: fixturesRoot().appendingPathComponent("models/Fill.mlpackage"))
}

private let click = [Mask.Point(x: 0.44, y: 0.55, include: true)]
private let clickBeside = [Mask.Point(x: 0.53, y: 0.55, include: true)]

@Test func aFillKeepsWhatTheModelPaintedInsideTheSelectionAndLeavesTheRest() async throws {
    let dir = scratchDir("fill")
    defer { try? FileManager.default.removeItem(at: dir) }
    let jpg = try pinkJPEG("DSC00030.JPG", in: dir)
    let renderer = Renderer(cacheDir: dir.appendingPathComponent("cache"), segment: pickingABox)
    let model = try MLModel(contentsOf: try await fillModel())

    let (made, replaced) = try renderer.fill([click], in: try image(jpg), with: model) { false }

    #expect(made.count == 1 && replaced.isEmpty)
    let removal = try #require(made.first).removal
    let reach = Int(Fill.padding) + Patch.ring
    let picked = box(around: click[0])
    #expect(removal.x <= Int(picked.minX) - reach + 12)
    #expect(removal.x + removal.width >= Int(picked.maxX) + reach - 12)
    let url = Removals.patchURL(removal.patch, forImagePath: jpg.path)
    try FileManager.default.createDirectory(
        at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try made[0].file.write(to: url)
    let drawn = try #require(
        CIImage(
            contentsOf: try renderer.render(
                file: try image(jpg).with(removals: Removals(list: [removal], readable: true)),
                edit: .identity, maxPixel: 1200)))
    let inside = meanChannels(of: drawn, region: picked.insetBy(dx: 12, dy: 12))
    let outside = meanChannels(of: drawn, region: CGRect(x: 900, y: 100, width: 150, height: 150))
    #expect(inside.green > inside.red + 80, "\(inside)")
    #expect(outside.red > outside.green + 80, "\(outside)")
}

@Test func fillingThroughTheServiceWritesThePatchThenTheListAndAFillThatReachesItReplacesIt()
    async throws
{
    guard requireExifTool() else { return }
    let dir = scratchDir("fill-service")
    defer { try? FileManager.default.removeItem(at: dir) }
    let shoot = "2026-11-30_fill"
    let library = dir.appendingPathComponent("library")
    let jpg = try pinkJPEG("\(shoot)/DSC00031.JPG", in: library)
    let models = dir.appendingPathComponent("models")
    let installed = models.appendingPathComponent(ModelEntry.fillHole.folderName)
    try FileManager.default.createDirectory(at: installed, withIntermediateDirectories: true)
    try FileManager.default.copyItem(
        at: try await fillModel(), to: installed.appendingPathComponent("model.mlmodelc"))
    let service = LibraryService(
        thumbnailer: Thumbnailer(cacheDir: dir.appendingPathComponent("thumbs")),
        renderer: Renderer(cacheDir: dir.appendingPathComponent("renders"), segment: pickingABox),
        modelStore: ModelStore(folder: models))
    _ = try service.setRoot(
        path: library.path, indexPath: dir.appendingPathComponent("index.sqlite").path)
    func patchOnDisk(_ removal: Removal) -> Bool {
        FileManager.default.fileExists(
            atPath: Removals.patchURL(removal.patch, forImagePath: jpg.path).path)
    }

    let first = try service.fillRemovals(
        shoot: shoot, path: jpg.path, selections: [click], replacing: [])
    let made = try #require(first.removals.list.first)
    #expect(first.removals.list.count == 1 && patchOnDisk(made))
    #expect(XMP.read(file: try image(jpg)).removals.list == [made])

    #expect(throws: LibraryService.ServiceError.self, "the caller's list is out of date") {
        try service.fillRemovals(shoot: shoot, path: jpg.path, selections: [click], replacing: [])
    }
    #expect(throws: Fill.FillError.nothingToRemove, "a click cannot pick what is already removed") {
        try service.fillRemovals(
            shoot: shoot, path: jpg.path, selections: [click], replacing: [made])
    }

    let second = try service.fillRemovals(
        shoot: shoot, path: jpg.path, selections: [clickBeside], replacing: [made])
    let merged = try #require(second.removals.list.first)
    #expect(second.removals.list.count == 1 && merged.id != made.id && patchOnDisk(merged))
    #expect(merged.width > made.width, "the old hole and the new one are one removal now")
    #expect(patchOnDisk(made), "the replaced patch stays for undo")
}
