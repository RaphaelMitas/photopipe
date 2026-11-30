import CoreImage
import Foundation
import Testing

@testable import PhotopipeCoreKit

private let patchA = String(repeating: "a", count: 64)
private let patchB = String(repeating: "b", count: 64)

private func removal(_ id: String, _ patch: String = patchA) -> Removal {
    Removal(id: id, patch: patch, x: 120, y: 80, width: 640, height: 480)
}

private func tempDir() throws -> URL {
    let dir = scratchDir("removals")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
}

private func fakeRaw(_ name: String, in dir: URL) throws -> URL {
    let raw = dir.appendingPathComponent(name)
    try FileManager.default.createDirectory(
        at: raw.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data("raw".utf8).write(to: raw)
    return raw
}

private func grayJPEG(_ name: String, in dir: URL) throws -> URL {
    let jpg = dir.appendingPathComponent(name)
    let gray = CIImage(color: CIColor(red: 0.5, green: 0.5, blue: 0.5))
        .cropped(to: CGRect(x: 0, y: 0, width: 32, height: 32))
    try CIContext().writeJPEGRepresentation(
        of: gray, to: jpg, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
    return jpg
}

private func putPatch(_ patch: String, beside photo: URL) throws {
    let url = Removals.patchURL(patch, forImagePath: photo.path)
    try FileManager.default.createDirectory(
        at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data("pixels".utf8).write(to: url)
}

private func sidecar(_ attributes: String) -> String {
    """
    <x:xmpmeta xmlns:x="adobe:ns:meta/">
     <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description rdf:about="" xmlns:photopipe="https://photopipe.net/ns/1.0/" \(attributes)/>
     </rdf:RDF>
    </x:xmpmeta>
    """
}

@Test(arguments: [
    #"[{"id":"a","patch":"\#(patchA)","x":1,"y":2,"width":3,"height":4,"shape":"new"}]"#,
    #"[{"id":"a","patch":"../../etc/passwd","x":1,"y":2,"width":3,"height":4}]"#,
    #"[{"id":"a","patch":"\#(patchA)","x":1,"y":2,"width":0,"height":4}]"#,
    #"[{"id":"a","patch":"\#(patchA)","x":1,"y":2,"width":3,"height":4},{"id":"a","patch":"\#(patchB)","x":1,"y":2,"width":3,"height":4}]"#,
    #"{"id":"a"}"#,
    "["
        + (0...Removals.limit).map {
            #"{"id":"r\#($0)","patch":"\#(patchA)","x":1,"y":2,"width":3,"height":4}"#
        }
        .joined(separator: ",") + "]",
])
func aListThisBuildCannotHoldIsUnreadableNotEmptyOrTrimmed(json: String) {
    #expect(Removals(json: json, reader: "1") == .unreadable)
}

@Test func aNewerReaderMakesTheRemovalsUnreadable() throws {
    let json = try Removals.json([removal("a")])
    #expect(Removals(json: json, reader: "1").list == [removal("a")])
    #expect(Removals(json: json, reader: "2") == .unreadable)
    #expect(Removals(json: nil, reader: "2") == .unreadable)
    #expect(Removals(json: json, reader: "soon") == .unreadable)
    #expect(Removals(json: nil, reader: nil) == .none)
}

@Test func removalsSurviveBothWritersAndLaterRatingAndEditWrites() throws {
    guard requireExifTool() else { return }
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let list = [removal("first"), removal("second", patchB)]
    let fixture = fixturesRoot().appendingPathComponent("sidecars/lightroom-masks.xmp")

    let viaExifTool = try fakeRaw("exiftool/DSC00001.ARW", in: dir)
    try FileManager.default.copyItem(
        at: fixture, to: XMP.sidecarURL(forImagePath: viaExifTool.path))
    try XMP.writeRemovals(list, file: try image(viaExifTool))
    try XMP.writeEdit(Edit(exposure: 1), file: try image(viaExifTool))
    try XMP.writeRating(4, file: try image(viaExifTool))

    let viaText = try fakeRaw("text/DSC00001.ARW", in: dir)
    try XMP.writeText(XMP.removalTags(list), clearing: false, file: try image(viaText))
    try writeTextEdit(Edit(exposure: 1), at: viaText)
    try writeTextRating(4, at: viaText)

    for raw in [viaExifTool, viaText] {
        let read = XMP.read(file: try image(raw))
        #expect(read.removals == Removals(list: list, readable: true), "\(raw.path)")
        #expect(read.rating == 4 && read.edit.exposure == 1)
        let written = XMP.sidecarURL(forImagePath: raw.path)
        #expect(try exiftoolTag("-XMP-photopipe:Reader", of: written) == "1")
    }

    try XMP.writeRemovals([], file: try image(viaExifTool))
    try XMP.writeText(XMP.removalTags([]), clearing: true, file: try image(viaText))
    for raw in [viaExifTool, viaText] {
        let written = XMP.sidecarURL(forImagePath: raw.path)
        #expect(XMP.read(file: try image(raw)).removals == .none)
        #expect(try exiftoolTag("-XMP-photopipe:Reader", of: written) == "")
        #expect(XMP.read(file: try image(raw)).rating == 4)
    }
}

@Test func removalsOnAJPEGLiveInItsOwnXMP() throws {
    guard requireExifTool() else { return }
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let jpg = try grayJPEG("DSC00002.JPG", in: dir)

    try XMP.writeRemovals([removal("only")], file: try image(jpg))

    #expect(XMP.read(file: try image(jpg)).removals.list == [removal("only")])
    #expect(try FileManager.default.contentsOfDirectory(atPath: dir.path) == ["DSC00002.JPG"])
}

@Test func aSidecarStartedFromAJPEGCarriesEveryPhotopipeTagIncludingOnesFromANewerBuild() throws {
    guard requireExifTool() else { return }
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let jpg = try grayJPEG("DSC00003.JPG", in: dir)
    let json = try Removals.json([removal("kept")])
    let packet = dir.appendingPathComponent("packet.xmp")
    let escaped = json.replacingOccurrences(of: "\"", with: "&quot;")
    try sidecar(
        #"photopipe:Removals="\#(escaped)" photopipe:Reader="2" photopipe:Later="from a newer build""#
    ).write(to: packet, atomically: true, encoding: .utf8)
    try ExifTool.shared.write(["-overwrite_original", "-xmp<=\(packet.path)", jpg.path])
    #expect(XMP.read(file: try image(jpg)).removals == .unreadable)

    try XMP.writeText(XMP.ratingTags(3), clearing: false, file: try image(jpg))

    let started = try String(
        contentsOf: XMP.sidecarURL(forImagePath: jpg.path), encoding: .utf8)
    #expect(started.contains(#"photopipe:Later="from a newer build""#))
    #expect(started.contains(#"photopipe:Reader="2""#))
    #expect(started.contains(patchA))
    let read = XMP.read(file: try image(jpg))
    #expect(read.rating == 3 && read.removals == .unreadable)
}

@Test func aSidecarThatCannotBeOpenedLeavesTheRemovalsUnknownNotEmpty() throws {
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let raw = try fakeRaw("DSC00004.ARW", in: dir)
    let written = XMP.sidecarURL(forImagePath: raw.path)
    try sidecar(#"photopipe:Reader="1""#).write(to: written, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: written.path)
    defer {
        try? FileManager.default.setAttributes(
            [.posixPermissions: 0o644], ofItemAtPath: written.path)
    }

    #expect(XMP.read(file: try image(raw)).removals == .unreadable)
}

@Test func setRemovalsNeedsThePatchOnDiskAndTheListOutlivesARescan() throws {
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let shoot = "2026-11-30_removals"
    let raw = try fakeRaw("\(shoot)/DSC00005.ARW", in: dir)
    let other = try fakeRaw("\(shoot)/DSC00006.ARW", in: dir)
    let service = makeService(in: dir)
    _ = try service.setRoot(path: dir.path, indexPath: dir.appendingPathComponent("index.sqlite").path)
    func listed() throws -> Removals? {
        try service.listImages(shoot: shoot).first { $0.rel == "DSC00005.ARW" }?.removals
    }

    #expect(throws: LibraryService.ServiceError.self) {
        try service.setRemovals(shoot: shoot, path: raw.path, removals: [removal("one")])
    }
    #expect(!FileManager.default.fileExists(atPath: XMP.sidecarURL(forImagePath: raw.path).path))

    try putPatch(patchA, beside: raw)
    let change = try service.setRemovals(shoot: shoot, path: raw.path, removals: [removal("one")])
    #expect(change.removals.list == [removal("one")])

    try FileManager.default.removeItem(at: Removals.patchURL(patchA, forImagePath: raw.path))
    _ = try service.setRemovals(shoot: shoot, path: raw.path, removals: [removal("one")])
    #expect(throws: LibraryService.ServiceError.self) {
        try service.setRemovals(
            shoot: shoot, path: raw.path, removals: [removal("one"), removal("two", patchB)])
    }

    _ = try service.trashImages(shoot: shoot, paths: [other.path])
    #expect(try listed()?.list == [removal("one")])
}

@Test func removalsANewerBuildWroteCannotBeReplaced() throws {
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let shoot = "2026-11-30_newer"
    let raw = try fakeRaw("\(shoot)/DSC00007.ARW", in: dir)
    let newer = sidecar(#"photopipe:Removals="[]" photopipe:Reader="2""#)
    let written = XMP.sidecarURL(forImagePath: raw.path)
    try newer.write(to: written, atomically: true, encoding: .utf8)
    let service = makeService(in: dir)
    _ = try service.setRoot(path: dir.path, indexPath: dir.appendingPathComponent("index.sqlite").path)

    #expect(throws: LibraryService.ServiceError.self) {
        try service.setRemovals(shoot: shoot, path: raw.path, removals: [])
    }
    #expect(try String(contentsOf: written, encoding: .utf8) == newer)
}

@Test func trashingAPhotoTakesItsPatchesAlong() throws {
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let shoot = "2026-11-30_trash"
    let raw = try fakeRaw("\(shoot)/DSC00008.ARW", in: dir)
    let kept = try fakeRaw("\(shoot)/DSC00009.ARW", in: dir)
    try putPatch(patchA, beside: raw)
    try putPatch(patchA, beside: kept)
    let service = makeService(in: dir)
    _ = try service.setRoot(path: dir.path, indexPath: dir.appendingPathComponent("index.sqlite").path)

    _ = try service.trashImages(shoot: shoot, paths: [raw.path])

    let fm = FileManager.default
    #expect(!fm.fileExists(atPath: Removals.folder(forImagePath: raw.path).path))
    #expect(fm.fileExists(atPath: Removals.patchURL(patchA, forImagePath: kept.path).path))
    #expect(try service.listImages(shoot: shoot).map(\.rel) == ["DSC00009.ARW"])
}

@Test func aPhotoWithRemovalsIsNotExportedWithoutThem() throws {
    let dir = try tempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let jpg = try grayJPEG("DSC00010.JPG", in: dir)
    let renderer = Renderer(cacheDir: dir.appendingPathComponent("cache"))
    let out = dir.appendingPathComponent("out.jpg")

    for removals in [Removals(list: [removal("one")], readable: true), .unreadable] {
        let file = try image(jpg).with(removals: removals)
        #expect(throws: Renderer.RenderError.self) {
            try renderer.exportJPEG(file: file, edit: .identity, quality: 0.9, to: out)
        }
    }
    try renderer.exportJPEG(file: try image(jpg), edit: .identity, quality: 0.9, to: out)
    #expect(FileManager.default.fileExists(atPath: out.path))
}
