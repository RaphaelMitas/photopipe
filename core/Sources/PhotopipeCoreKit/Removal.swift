import Foundation

public struct Removal: Codable, Equatable, Sendable {
    public var id: String
    public var patch: String
    public var x: Int
    public var y: Int
    public var width: Int
    public var height: Int

    enum CodingKeys: String, CodingKey {
        case id, patch, x, y, width, height
    }

    static let sideLimit = 100_000

    public init(id: String, patch: String, x: Int, y: Int, width: Int, height: Int) {
        self.id = id
        self.patch = patch
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    var isSane: Bool {
        !id.isEmpty && id.utf8.count <= 64 && Self.isPatchName(patch)
            && (0..<Self.sideLimit).contains(x) && (0..<Self.sideLimit).contains(y)
            && (1...Self.sideLimit).contains(width) && (1...Self.sideLimit).contains(height)
    }

    static func isPatchName(_ name: String) -> Bool {
        name.utf8.count == 64
            && name.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
}

public struct Removals: Codable, Equatable, Sendable {
    public var list: [Removal]
    public var readable: Bool

    public static let none = Removals(list: [], readable: true)
    static let unreadable = Removals(list: [], readable: false)

    static let limit = 64
    static let reader = 1

    init(list: [Removal], readable: Bool) {
        self.list = list
        self.readable = readable
    }

    init(json: String?, reader: String?) {
        if let reader, Int(reader).map((0...Self.reader).contains) != true {
            self = .unreadable
        } else if let json {
            self = Self.strictList(json).map { Removals(list: $0, readable: true) } ?? .unreadable
        } else {
            self = .none
        }
    }

    static func isWhole(_ list: [Removal]) -> Bool {
        list.count <= limit && list.allSatisfy(\.isSane)
            && Set(list.map(\.id)).count == list.count
    }

    private static func strictList(_ json: String) -> [Removal]? {
        let data = Data(json.utf8)
        guard let entries = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
            entries.allSatisfy({ $0.keys.allSatisfy { Removal.CodingKeys(stringValue: $0) != nil } }),
            let list = try? JSONDecoder().decode([Removal].self, from: data), isWhole(list)
        else { return nil }
        return list
    }

    static func json(_ list: [Removal]) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return String(decoding: try encoder.encode(list), as: UTF8.self)
    }

    static func folder(forImagePath path: String) -> URL {
        URL(fileURLWithPath: path).appendingPathExtension("photopipe")
    }

    static func patchURL(_ patch: String, forImagePath path: String) -> URL {
        folder(forImagePath: path).appendingPathComponent(patch).appendingPathExtension("pppatch")
    }
}
