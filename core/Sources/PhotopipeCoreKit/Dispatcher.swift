import Foundation

public final class Dispatcher: Sendable {
    private let library: LibraryService

    public init(library: LibraryService = LibraryService()) {
        self.library = library
    }

    public func dispatch(method: String, params: String? = nil) -> (ok: Bool, text: String) {
        let decoded: JSONValue?
        do {
            decoded = try params.map { try JSONDecoder().decode(JSONValue.self, from: Data($0.utf8)) }
        } catch {
            return (false, "bad_request: malformed params: \(error.localizedDescription)")
        }
        do {
            let result = try result(for: Request(method: method, params: decoded))
            return (true, String(decoding: try JSONEncoder().encode(result), as: UTF8.self))
        } catch let error as WireError {
            return (false, "\(error.wire.code): \(error.wire.message)")
        } catch {
            return (false, "io_error: \(error)")
        }
    }

    static func viewport(from value: JSONValue?) -> CropRect? {
        guard let value,
            let left = value["left"]?.doubleValue, let top = value["top"]?.doubleValue,
            let right = value["right"]?.doubleValue, let bottom = value["bottom"]?.doubleValue
        else { return nil }
        return CropRect(left: left, top: top, right: right, bottom: bottom).sanitized()
    }

    private func result(for request: Request) throws -> any Encodable {
        switch request.method {
        case "ping":
            return ["pong": true]
        case "imageExtensions":
            return ["extensions": imageExtensions.sorted()]
        case "setRoot":
            return try library.setRoot(
                path: request.string("path"), indexPath: request.param("indexPath")?.stringValue)
        case "listShoots":
            return ["shoots": library.listShoots()]
        case "listImages":
            return ["images": try library.listImages(shoot: request.string("shoot"))]
        case "scoreShoot":
            return try library.scoreShoot(shoot: request.string("shoot"))
        case "stackShoot":
            return try library.stackShoot(shoot: request.string("shoot"))
        case "thumbnail":
            let cachePath = try library.thumbnail(
                path: request.string("path"), maxPixel: request.param("maxPixel")?.intValue ?? 256)
            return ["cachePath": cachePath]
        case "render":
            return try library.render(
                path: request.string("path"), edit: request.edit() ?? .identity,
                maxPixel: request.param("maxPixel")?.intValue ?? 2000,
                viewport: Self.viewport(from: request.param("viewport")),
                decoderVersion: request.param("decoderVersion")?.intValue)
        case "look":
            return try library.look(
                ids: request.strings("ids"),
                edited: request.param("edited")?.boolValue ?? true,
                longEdge: request.param("longEdge")?.intValue ?? 1024,
                at: try request.param("x").map { _ in
                    CGPoint(x: try request.fraction("x"), y: try request.fraction("y"))
                },
                sheet: request.param("sheet")?.boolValue ?? false,
                faces: request.param("faces")?.boolValue ?? false,
                maxBytes: request.int("maxBytes"))
        case "faces":
            return ["photos": try library.faces(ids: request.strings("ids"))]
        case "describe":
            return ["photos": try library.describe(ids: request.strings("ids"))]
        case "originals":
            return ["files": try library.originals(ids: request.strings("ids"))]
        case "maskOverlay":
            let cachePath = try library.maskOverlay(
                path: request.string("path"),
                source: required("source", Mask.Source(rawValue: request.string("source"))),
                points: request.decoded("points") ?? [],
                inverted: request.param("inverted")?.boolValue ?? false,
                edit: request.edit() ?? .identity,
                maxPixel: request.param("maxPixel")?.intValue ?? 2000)
            return ["cachePath": cachePath]
        case "maskAt":
            return try library.maskAt(
                path: request.string("path"), edit: request.edit() ?? .identity,
                points: request.decoded("points") ?? [],
                inverted: request.param("inverted")?.boolValue ?? false,
                at: CGPoint(x: request.fraction("x"), y: request.fraction("y")),
                include: request.param("include")?.boolValue ?? true,
                maxPixel: request.param("maxPixel")?.intValue ?? 2000)
        case "models":
            return library.models()
        case "downloadModel":
            try library.modelStore.download(request.string("id"))
            return library.models()
        case "cancelModelDownload":
            try library.modelStore.cancel(request.string("id"))
            return library.models()
        case "deleteModel":
            try library.modelStore.delete(request.string("id"))
            return library.models()
        case "setRating":
            return try library.setRating(
                shoot: request.string("shoot"), path: request.string("path"),
                rating: request.int("rating"))
        case "setFlag":
            return try library.setFlag(
                shoot: request.string("shoot"), path: request.string("path"),
                flag: request.int("flag"))
        case "setEdit":
            return try library.setEdit(
                shoot: request.string("shoot"), path: request.string("path"),
                edit: required("edit", request.edit()))
        case "setRemovals":
            return try library.setRemovals(
                shoot: request.string("shoot"), path: request.string("path"),
                removals: required("removals", request.decoded("removals")),
                replacing: required("replacing", request.decoded("replacing")))
        case "removalDraft":
            return try library.removalDraft(
                path: request.string("path"), edit: request.edit() ?? .identity,
                selections: required("selections", request.decoded("selections")),
                maxPixel: request.param("maxPixel")?.intValue ?? 2000)
        case "fillRemovals":
            return try library.fillRemovals(
                shoot: request.string("shoot"), path: request.string("path"),
                selections: required("selections", request.decoded("selections")),
                replacing: required("replacing", request.decoded("replacing")))
        case "cancelFill":
            try library.cancelFill(shoot: request.string("shoot"), path: request.string("path"))
            return [String: String]()
        case "rawDefaults":
            let asShot = try library.rawDefaults(
                path: request.string("path"),
                decoderVersion: request.param("decoderVersion")?.intValue)
            return [
                "temperature": asShot?.temperature, "tint": asShot?.tint,
                "denoise": asShot.map { $0.denoise * 100 },
            ]
        case "trash":
            return try library.trashImages(
                shoot: request.string("shoot"), paths: request.strings("paths"))
        case "decoderAvailability":
            return ["raw9": library.raw9Availability()]
        case "decoderSupport":
            return try library.decoderSupport(paths: request.strings("paths"))
        case "exportFiles":
            return try library.startExport(
                shoot: request.string("shoot"), paths: request.strings("paths"),
                destination: request.string("destination"),
                zip: request.param("zip")?.boolValue ?? false,
                flatten: request.param("flatten")?.boolValue ?? true,
                format: ExportFormat(rawValue: request.param("format")?.stringValue ?? "original")
                    ?? .original,
                quality: request.param("quality")?.intValue ?? 90,
                longEdge: request.param("longEdge")?.intValue,
                decoderVersion: request.param("decoderVersion")?.intValue,
                names: request.param("names")?.stringArrayValue)
        case "exportStatus":
            return try library.exportStatus(id: request.string("id"))
        case "cancelExport":
            return try library.cancelExport(id: request.string("id"))
        case "createProject":
            return try library.createProject(
                name: request.string("name"), notes: request.string("notes"))
        case "importFiles":
            return try library.startImport(
                shoot: request.string("shoot"), paths: request.strings("paths"))
        case "updateProject":
            return try library.updateProject(
                shoot: request.string("shoot"), name: request.string("name"),
                day: request.param("day")?.stringValue, notes: request.string("notes"),
                cover: request.param("cover")?.stringValue)
        case "captureDate":
            let day = try library.captureDate(path: request.string("path"))
            return ["day": day]
        case "rescan":
            library.rescanNow()
            return [String: String]()
        case "status":
            return library.status(since: request.param("since")?.intValue)
        default:
            throw DispatchError.unknownMethod(request.method)
        }
    }
}

private enum DispatchError: WireError {
    case invalidParams(String)
    case unknownMethod(String)

    var wire: ResponseError {
        switch self {
        case .invalidParams(let key): ResponseError(code: "invalid_params", message: "\(key) required")
        case .unknownMethod(let method):
            ResponseError(code: "unknown_method", message: "unknown method: \(method)")
        }
    }
}

private func required<Value>(_ key: String, _ value: Value?) throws -> Value {
    guard let value else { throw DispatchError.invalidParams(key) }
    return value
}

extension Request {
    fileprivate func param(_ key: String) -> JSONValue? { params?[key] }

    fileprivate func string(_ key: String) throws -> String {
        try required(key, param(key)?.stringValue)
    }

    fileprivate func int(_ key: String) throws -> Int {
        try required(key, param(key)?.intValue)
    }

    fileprivate func fraction(_ key: String) throws -> Double {
        try required(key, param(key)?.doubleValue.flatMap { (0...1).contains($0) ? $0 : nil })
    }

    fileprivate func strings(_ key: String) throws -> [String] {
        try required(key, param(key)?.stringArrayValue)
    }

    fileprivate func decoded<Value: Decodable>(_ key: String) throws -> Value? {
        guard let value = param(key) else { return nil }
        return try JSONDecoder().decode(Value.self, from: JSONEncoder().encode(value))
    }

    fileprivate func edit() throws -> Edit? { try decoded("edit") }
}
