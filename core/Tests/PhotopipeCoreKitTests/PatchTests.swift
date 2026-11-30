import CoreImage
import Foundation
import Testing

@testable import PhotopipeCoreKit

private let reader = CIContext(options: [.cacheIntermediates: false])

private func tempDir() throws -> URL {
    let dir = scratchDir("patches")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
}

private func keep(
    _ color: (Int, Int) -> [Float], width: Int, height: Int, at spot: (x: Int, y: Int),
    beside photo: URL
) throws -> Removal {
    var values = [Float](repeating: 0, count: width * height * 4)
    for row in 0..<height {
        for column in 0..<width {
            let inside =
                (Patch.ring..<width - Patch.ring).contains(column)
                && (Patch.ring..<height - Patch.ring).contains(row)
            values.replaceSubrange(
                (row * width + column) * 4..<(row * width + column) * 4 + 4,
                with: color(column, row) + [inside ? 1 : 0])
        }
    }
    let file = try Patch.file(width: width, height: height, rgbCoverage: values)
    let name = Patch.name(of: file)
    let url = Removals.patchURL(name, forImagePath: photo.path)
    try FileManager.default.createDirectory(
        at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try file.write(to: url)
    return Removal(id: name, patch: name, x: spot.x, y: spot.y, width: width, height: height)
}

private func removing(_ removals: [Removal], from photo: URL) throws -> ImageFile {
    try image(photo).with(removals: Removals(list: removals, readable: true))
}

private func inside(_ removal: Removal, of height: CGFloat, scale: CGFloat = 1) -> CGRect {
    CGRect(
        x: CGFloat(removal.x + Patch.ring) * scale,
        y: height - CGFloat(removal.y + removal.height - Patch.ring) * scale,
        width: CGFloat(removal.width - 2 * Patch.ring) * scale,
        height: CGFloat(removal.height - 2 * Patch.ring) * scale
    ).integral
}

private func grayJPEG(in dir: URL, side: Int = 512) throws -> URL {
    let jpg = dir.appendingPathComponent("DSC00020.JPG")
    let gray = CIImage(color: CIColor(red: 0.5, green: 0.5, blue: 0.5))
        .cropped(to: CGRect(x: 0, y: 0, width: side, height: side))
    try reader.writeJPEGRepresentation(
        of: gray, to: jpg, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
    return jpg
}

private func red(_: Int, _: Int) -> [Float] { [0.8, 0.02, 0.02] }

@Test func aPatchIsDrawnWhereItsRemovalSaysAndNowhereElse() throws {
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let jpg = try grayJPEG(in: dir)
    let removal = try keep(red, width: 200, height: 160, at: (40, 60), beside: jpg)
    let renderer = Renderer(cacheDir: dir.appendingPathComponent("cache"))

    let drawn = try #require(
        CIImage(
            contentsOf: try renderer.render(
                file: try removing([removal], from: jpg), edit: .identity, maxPixel: 512)))

    let hole = inside(removal, of: 512)
    let filled = meanChannels(of: drawn, region: hole)
    #expect(filled.red > 200 && filled.green < 60)
    let mirrored = meanChannels(
        of: drawn, region: CGRect(x: hole.minX, y: 512 - hole.maxY, width: 60, height: 40))
    #expect(abs(mirrored.red - mirrored.green) < 4, "the removal's y counts from the top")
    let ring = meanChannels(
        of: drawn, region: CGRect(x: 44, y: hole.minY, width: CGFloat(Patch.ring - 8), height: hole.height))
    #expect(abs(ring.red - ring.green) < 4, "the ring keeps the photo's own pixels")
}

@Test func aMissingPatchShowsInThePreviewAndStopsTheExport() throws {
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let jpg = try grayJPEG(in: dir)
    let removal = try keep(red, width: 200, height: 160, at: (40, 60), beside: jpg)
    let renderer = Renderer(cacheDir: dir.appendingPathComponent("cache"))
    let whole = try removing([removal], from: jpg)
    #expect(try renderer.preview(file: whole, edit: .identity, maxPixel: 256).missingRemovals == false)
    try renderer.exportJPEG(
        file: whole, edit: .identity, quality: 0.9, to: dir.appendingPathComponent("whole.jpg"))

    try FileManager.default.removeItem(at: Removals.folder(forImagePath: jpg.path))
    let fresh = Renderer(cacheDir: dir.appendingPathComponent("cache"))

    let preview = try fresh.preview(file: whole, edit: .identity, maxPixel: 256)
    #expect(preview.missingRemovals)
    let shown = meanChannels(of: try #require(CIImage(contentsOf: URL(fileURLWithPath: preview.cachePath))))
    #expect(abs(shown.red - shown.green) < 4, "a render made with the patch is not served once it is gone")
    #expect(throws: Renderer.RemovalsNotDrawn.self) {
        try fresh.exportJPEG(
            file: whole, edit: .identity, quality: 0.9, to: dir.appendingPathComponent("out.jpg"))
    }
}

@Test func aMaskLeavesARemovedAreaAlone() throws {
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let jpg = try grayJPEG(in: dir)
    let own: (Int, Int) -> [Float] = { _, _ in [0.214, 0.214, 0.214] }
    let removal = try keep(own, width: 200, height: 160, at: (40, 60), beside: jpg)
    let everything: Masker.Segment = { photo, _, _ in
        CIImage(color: .white).cropped(to: photo.extent)
    }
    let renderer = Renderer(cacheDir: dir.appendingPathComponent("cache"), segment: everything)
    var brighter = LocalAdjust.identity
    brighter.exposure = 2
    let edit = Edit(masks: [Mask(id: "all", source: .subject, adjust: brighter)])

    let drawn = try #require(
        CIImage(
            contentsOf: try renderer.render(
                file: try removing([removal], from: jpg), edit: edit, maxPixel: 512)))

    let hole = inside(removal, of: 512).insetBy(dx: 12, dy: 12)
    #expect(meanChannels(of: drawn, region: hole).red < 140)
    #expect(meanChannels(of: drawn, region: CGRect(x: 300, y: 300, width: 100, height: 100)).red > 200)
}

private func ownPixels(of stage: CIImage, at spot: (x: Int, y: Int), width: Int, height: Int)
    -> (Int, Int) -> [Float]
{
    let area = CGRect(
        x: CGFloat(spot.x), y: stage.extent.height - CGFloat(spot.y + height), width: CGFloat(width),
        height: CGFloat(height))
    let own = Fill.Plane(stage, in: area).values
    return { column, row in (0..<3).map { own[(row * width + column) * 4 + $0] } }
}

@Test func keptPixelsFollowExposureAndWhiteBalanceOnARaw() throws {
    guard let fixture = rawFixture("sony-a7iv.arw") else { return }
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let raw = dir.appendingPathComponent("DSC00021.ARW")
    try FileManager.default.copyItem(at: fixture, to: raw)
    let renderer = Renderer(cacheDir: dir.appendingPathComponent("cache"))
    let stage = try renderer.linearStage(of: try image(raw), drawing: [])
    let (width, height) = (600, 500)
    let spot = (x: 3000, y: 2000)
    let own = ownPixels(of: stage, at: spot, width: width, height: height)
    let kept = try keep(own, width: width, height: height, at: spot, beside: raw)
    let dimmed = try keep(
        { column, row in
            let ring =
                !(Patch.ring..<width - Patch.ring).contains(column)
                || !(Patch.ring..<height - Patch.ring).contains(row)
            return ring ? own(column, row) : own(column, row).map { $0 / 4 }
        }, width: width, height: height, at: spot, beside: raw)
    let defaults = try #require(try renderer.rawDefaults(for: try image(raw)))
    let edited = Edit(
        exposure: 1.5, temperature: defaults.temperature + 900, tint: defaults.tint - 8)
    let (wide, high) = (Double(stage.extent.width), Double(stage.extent.height))
    let around = CropRect(
        left: Double(spot.x - 100) / wide, top: Double(spot.y - 100) / high,
        right: Double(spot.x + width + 100) / wide, bottom: Double(spot.y + height + 100) / high)
    func hole(_ removals: [Removal], _ edit: Edit, fullSize: Bool) throws -> [Double] {
        let drawn = try #require(
            CIImage(
                contentsOf: try renderer.render(
                    file: try removing(removals, from: raw), edit: edit,
                    maxPixel: fullSize ? width + 200 : 1408, viewport: fullSize ? around : nil)))
        let scale = fullSize ? 1 : 1408 / stage.extent.width
        let region =
            fullSize
            ? CGRect(x: 160, y: 160, width: width - 120, height: height - 120)
            : inside(kept, of: stage.extent.height * scale, scale: scale)
        let mean = meanChannels(of: drawn, region: region)
        return [mean.red, mean.green, mean.blue]
    }
    func apart(_ left: [Double], _ right: [Double]) -> Double {
        zip(left, right).map { abs($0 - $1) }.max() ?? 0
    }

    let bare = try hole([], edited, fullSize: true)
    let followed = try hole([kept], edited, fullSize: true)
    #expect(apart(followed, bare) <= 2, "\(followed) against \(bare)")
    let unedited = try hole([], .identity, fullSize: true)
    let darker = try hole([dimmed], .identity, fullSize: true)
    #expect(
        apart(darker, unedited) > 15,
        "the patch is what is drawn, not the photo: \(darker) against \(unedited)")

    let offsetUnedited = zip(
        try hole([kept], .identity, fullSize: false), try hole([], .identity, fullSize: false)
    ).map(-)
    let offsetEdited = zip(
        try hole([kept], edited, fullSize: false), try hole([], edited, fullSize: false)
    ).map(-)
    #expect(apart(offsetEdited, offsetUnedited) <= 2, "a preview follows the edit like the photo does")
}

@Test func aBlownOutRingGivesNoFitRatherThanOneTiedToTheExposureItWasFirstSeenAt() throws {
    let blown = [Float](repeating: 2, count: 200 * 200 * 4)
    let file = try Patch.file(width: 200, height: 200, rgbCoverage: blown)
    let patch = try #require(Patch(file: file, width: 200, height: 200))
    let drawn = DrawnPatch(
        removal: Removal(id: "sky", patch: Patch.name(of: file), x: 50, y: 50, width: 200, height: 200),
        patch: patch)
    let sky = CIImage(color: CIColor(red: 2, green: 2, blue: 2))
        .cropped(to: CGRect(x: 0, y: 0, width: 400, height: 400))

    #expect(drawn.matrix(matching: sky, scale: 1) == nil)
}

@Test(arguments: [Int32(1), 3, 6, 8])
func aPatchDrawnUprightLandsOnTheSensorWhereThePhotoIsTurned(turn: Int32) {
    let sensor = CIImage(color: .black).cropped(to: CGRect(x: 0, y: 0, width: 300, height: 200))
    let spot = CGRect(x: 20, y: 30, width: 50, height: 60)
    let stage = PatchStage()
    stage.inputImage = sensor
    stage.turn = turn
    stage.draw = { upright in
        CIImage(color: .white).cropped(to: spot).composited(over: upright)
    }

    let drawn = stage.outputImage
    #expect(drawn?.extent == sensor.extent)
    let upright = drawn?.oriented(forExifOrientation: turn)
    #expect(upright.map { meanChannels(of: $0, region: spot).red } == 255)
    let elsewhere = CGRect(x: 100, y: 100, width: 50, height: 50)
    #expect(upright.map { meanChannels(of: $0, region: elsewhere).red } == 0)
}
