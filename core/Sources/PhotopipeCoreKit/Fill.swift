import CoreImage
import CoreML
import Foundation

enum Fill {
    enum FillError: WireError {
        case nothingToRemove
        case tooLarge
        case tooManyParts
        case cancelled

        var wire: ResponseError {
            switch self {
            case .nothingToRemove:
                ResponseError(code: "nothing_to_remove", message: "There is nothing new to remove here")
            case .tooLarge:
                ResponseError(code: "too_large", message: "This is too large to remove")
            case .tooManyParts:
                ResponseError(
                    code: "too_many_parts", message: "Too many separate things to remove at once")
            case .cancelled: ResponseError(code: "cancelled", message: "Cancelled")
            }
        }
    }

    static let padding = 48.0
    static let groupLimit = 8
    static let speckShare = 0.01
    private static let feather = 8.0
    static let reader = CIContext(options: [.cacheIntermediates: false])
    private static let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

    struct Grid {
        let width: Int
        let height: Int
        var cells: [Bool]

        init(width: Int, height: Int) {
            self.width = width
            self.height = height
            cells = [Bool](repeating: false, count: width * height)
        }

        init(_ image: CIImage, in extent: CGRect, above level: UInt8 = 127) {
            self.init(width: Int(extent.width), height: Int(extent.height))
            var bytes = [UInt8](repeating: 0, count: width * height)
            let shown = image.composited(over: CIImage(color: .black)).cropped(to: extent)
            Fill.reader.render(
                shown, toBitmap: &bytes, rowBytes: width, bounds: extent, format: .R8,
                colorSpace: nil)
            for cell in 0..<bytes.count { cells[cell] = bytes[cell] > level }
        }

        var extent: CGRect { CGRect(x: 0, y: 0, width: width, height: height) }

        var isEmpty: Bool { !cells.contains(true) }

        var image: CIImage {
            CIImage(
                bitmapData: Data(cells.map { $0 ? UInt8(255) : 0 }), bytesPerRow: width,
                size: CGSize(width: width, height: height), format: .L8, colorSpace: nil)
        }

        mutating func add(_ other: Grid) {
            for cell in 0..<cells.count where other.cells[cell] { cells[cell] = true }
        }

        func touches(_ other: Grid, within shared: CGRect) -> Bool {
            let area = shared.intersection(extent).integral
            guard !area.isEmpty else { return false }
            let rows = height - Int(area.maxY)..<height - Int(area.minY)
            return rows.contains { row in
                (Int(area.minX)..<Int(area.maxX)).contains { column in
                    cells[row * width + column] && other.cells[row * width + column]
                }
            }
        }

        func grown(by radius: Double) -> Grid {
            guard radius >= 0.5 else { return self }
            return Grid(
                image.clampedToExtent().applyingFilter(
                    "CIMorphologyMaximum", parameters: [kCIInputRadiusKey: radius]), in: extent)
        }

        func parts() -> [Grid] {
            var seen = [Bool](repeating: false, count: cells.count)
            var parts: [Grid] = []
            var stack: [Int] = []
            for start in 0..<cells.count where cells[start] && !seen[start] {
                var part = Grid(width: width, height: height)
                stack.append(start)
                seen[start] = true
                while let cell = stack.popLast() {
                    part.cells[cell] = true
                    let column = cell % width
                    for next in [cell - width, cell + width]
                    where next >= 0 && next < cells.count && cells[next] && !seen[next] {
                        seen[next] = true
                        stack.append(next)
                    }
                    if column > 0, cells[cell - 1], !seen[cell - 1] {
                        seen[cell - 1] = true
                        stack.append(cell - 1)
                    }
                    if column < width - 1, cells[cell + 1], !seen[cell + 1] {
                        seen[cell + 1] = true
                        stack.append(cell + 1)
                    }
                }
                parts.append(part)
            }
            return parts
        }

        var count: Int { cells.count(where: { $0 }) }

        func withoutSpecks() -> Grid {
            let parts = parts().map { ($0, $0.count) }
            guard let largest = parts.map(\.1).max() else { return self }
            var kept = Grid(width: width, height: height)
            for (part, size) in parts where Double(size) >= Double(largest) * Fill.speckShare {
                kept.add(part)
            }
            return kept
        }

        var box: CGRect? {
            var (left, right, top, bottom) = (width, -1, height, -1)
            for row in 0..<height {
                for column in 0..<width where cells[row * width + column] {
                    left = min(left, column)
                    right = max(right, column)
                    top = min(top, row)
                    bottom = max(bottom, row)
                }
            }
            guard right >= left else { return nil }
            return CGRect(
                x: left, y: height - bottom - 1, width: right - left + 1, height: bottom - top + 1)
        }
    }

    struct Group {
        var hole: Grid
        var box: CGRect
        var replaces: [Removal] = []
        var crop = CGRect.zero

        func touches(_ other: Group) -> Bool {
            hole.touches(other.hole, within: box.intersection(other.box))
        }

        mutating func add(_ other: Group) {
            hole.add(other.hole)
            box = box.union(other.box)
            replaces += other.replaces
        }
    }

    struct Plan {
        let groups: [Group]
        let full: CGRect
        let grid: CGRect

        var hole: Grid {
            groups.reduce(into: Grid(width: Int(grid.width), height: Int(grid.height))) {
                $0.add($1.hole)
            }
        }

        func upright(_ box: CGRect) -> CGRect {
            let (wide, high) = (full.width / grid.width, full.height / grid.height)
            return CGRect(
                x: box.minX * wide, y: box.minY * high, width: box.width * wide,
                height: box.height * high)
        }

        func onGrid(_ rect: CGRect) -> CGRect {
            let (wide, high) = (grid.width / full.width, grid.height / full.height)
            return CGRect(
                x: rect.minX * wide, y: rect.minY * high, width: rect.width * wide,
                height: rect.height * high)
        }
    }

    struct Made {
        let removal: Removal
        let file: Data
    }

    static func plan(
        picked: Grid, kept: [(removal: Removal, hole: Grid)], full: CGRect
    ) throws -> Plan {
        let grid = picked.extent
        var groups = picked.grown(by: padding * grid.width / full.width).parts().compactMap {
            part in part.box.map { Group(hole: part, box: $0) }
        }
        guard !groups.isEmpty else { throw FillError.nothingToRemove }
        var free = kept.compactMap { removal, hole in
            hole.box.map { Group(hole: hole, box: $0, replaces: [removal]) }
        }
        let plan = Plan(groups: [], full: full, grid: grid)

        var settled = false
        while !settled {
            settled = true
            for index in groups.indices {
                while let reached = free.firstIndex(where: groups[index].touches) {
                    groups[index].add(free.remove(at: reached))
                    settled = false
                }
                guard let crop = LaMa.crop(around: plan.upright(groups[index].box), in: full)
                else { throw FillError.tooLarge }
                groups[index].crop = crop
            }
            search: for first in groups.indices {
                let reach = plan.onGrid(groups[first].crop)
                for second in groups.indices
                where second != first && reach.intersects(groups[second].box) {
                    let joining = groups.remove(at: second)
                    groups[second < first ? first - 1 : first].add(joining)
                    settled = false
                    break search
                }
            }
        }
        guard groups.count <= groupLimit else { throw FillError.tooManyParts }
        return Plan(groups: groups, full: full, grid: grid)
    }

    struct Plane {
        let width: Int
        let height: Int
        var values: [Float]

        init(width: Int, height: Int) {
            self.width = width
            self.height = height
            values = [Float](repeating: 0, count: width * height * 4)
        }

        init(_ image: CIImage, in area: CGRect) {
            self.init(width: Int(area.width), height: Int(area.height))
            Fill.reader.render(
                image, toBitmap: &values, rowBytes: width * 16, bounds: area, format: .RGBAf,
                colorSpace: nil)
        }

        var area: CGRect { CGRect(x: 0, y: 0, width: width, height: height) }

        var image: CIImage {
            CIImage(
                bitmapData: values.withUnsafeBufferPointer { Data(buffer: $0) },
                bytesPerRow: width * 16, size: CGSize(width: width, height: height),
                format: .RGBAf, colorSpace: nil)
        }

        func blurred(_ sigma: Double) -> Plane {
            Plane(image.clampedToExtent().applyingGaussianBlur(sigma: sigma), in: area)
        }
    }

    private struct Seeded {
        var state: UInt64

        mutating func uniform() -> Float {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return Float(state >> 40) / Float(1 << 24)
        }

        mutating func gaussian() -> Float {
            sqrt(-2 * log(max(uniform(), 1e-7))) * cos(2 * .pi * uniform())
        }
    }

    private static func encoded(_ value: Float) -> Float {
        let clamped = min(max(value, 0), 1)
        return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * pow(clamped, 1 / 2.4) - 0.055
    }

    private static func linear(_ value: Float) -> Float {
        value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }

    private static func gray(_ values: [Float], width: Int, height: Int) throws -> CGImage {
        let bytes = values.map { UInt8(max(0, min(255, ($0 * 255).rounded()))) }
        guard let provider = CGDataProvider(data: Data(bytes) as CFData),
            let image = CGImage(
                width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8,
                bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
                bitmapInfo: CGBitmapInfo(rawValue: 0), provider: provider, decode: nil,
                shouldInterpolate: false, intent: .defaultIntent)
        else { throw LaMa.FillError.maskUndrawable }
        return image
    }

    struct Hole {
        let window: CGRect
        let width: Int
        let height: Int
        let region: [Bool]
        let cover: [Float]
        let frame: (left: Int, top: Int, width: Int, height: Int)

        init?(_ group: Group, in plan: Plan) {
            window = group.crop
            width = Int(window.width)
            height = Int(window.height)
            let stretched = group.hole.image.transformed(
                by: CGAffineTransform(
                    scaleX: plan.full.width / plan.grid.width,
                    y: plan.full.height / plan.grid.height))
            let grid = Grid(stretched, in: window)
            region = grid.cells
            let soft = Plane(
                grid.image.clampedToExtent().applyingGaussianBlur(sigma: Fill.feather / 2),
                in: grid.extent)
            let cover = (0..<width * height).map { cell -> Float in
                let value = min(1, 2 * soft.values[cell * 4])
                return value < 1.0 / 255 ? 0 : value
            }
            self.cover = cover
            var covered = Grid(width: width, height: height)
            covered.cells = cover.map { $0 > 0 }
            guard let box = covered.box else { return nil }
            let left = max(0, Int(box.minX) - Patch.ring)
            let top = max(0, height - Int(box.maxY) - Patch.ring)
            let right = min(width, Int(box.maxX) + Patch.ring)
            let bottom = min(height, height - Int(box.minY) + Patch.ring)
            frame = (left, top, right - left, bottom - top)
        }

        func ring(_ visit: (_ cell: Int) -> Void) {
            for row in frame.top..<frame.top + frame.height {
                for column in frame.left..<frame.left + frame.width
                where cover[row * width + column] == 0 {
                    visit(row * width + column)
                }
            }
        }
    }

    static func make(
        _ hole: Hole, from stage: CIImage, fullHeight: CGFloat, with model: MLModel
    ) throws -> Made {
        let (width, height) = (hole.width, hole.height)
        let photo = Plane(stage, in: hole.window)

        var brightest: Float = 1e-4
        hole.ring { cell in
            for channel in 0..<3 { brightest = max(brightest, photo.values[cell * 4 + channel]) }
        }
        let gain = min(max(1 / brightest, 0.125), 8)

        var lit = photo
        for index in 0..<lit.values.count where index % 4 != 3 { lit.values[index] *= gain }
        guard
            let crop = reader.createCGImage(
                lit.image, from: lit.area, format: .RGBA8, colorSpace: sRGB)
        else { throw LaMa.FillError.maskUndrawable }
        let mask = try gray(hole.region.map { $0 ? 1 : 0 }, width: width, height: height)
        let painted = Plane(try LaMa.fill(crop, hole: mask, with: model), in: lit.area)

        let anchor = (0..<3).map { channel -> Float in
            var ratios: [Float] = []
            hole.ring { cell in
                let guessed = painted.values[cell * 4 + channel] / gain
                if guessed > 0.002 { ratios.append(photo.values[cell * 4 + channel] / guessed) }
            }
            return ratios.isEmpty ? 1 : ratios.sorted()[ratios.count / 2]
        }
        var filled = photo
        for cell in 0..<width * height where hole.region[cell] || hole.cover[cell] > 0 {
            for channel in 0..<3 {
                filled.values[cell * 4 + channel] =
                    painted.values[cell * 4 + channel] / gain * anchor[channel]
            }
        }
        copyTexture(into: &filled, from: photo, around: hole, gain: gain)
        addGrain(to: &filled, around: hole, gain: gain)

        let frame = hole.frame
        var kept = [Float](repeating: 0, count: frame.width * frame.height * 4)
        for row in 0..<frame.height {
            for column in 0..<frame.width {
                let cell = (frame.top + row) * width + frame.left + column
                let source = hole.cover[cell] > 0 ? filled : photo
                for channel in 0..<3 {
                    kept[(row * frame.width + column) * 4 + channel] =
                        source.values[cell * 4 + channel]
                }
                kept[(row * frame.width + column) * 4 + 3] = hole.cover[cell]
            }
        }
        let file = try Patch.file(width: frame.width, height: frame.height, rgbCoverage: kept)
        let name = Patch.name(of: file)
        return Made(
            removal: Removal(
                id: String(UUID().uuidString.prefix(8)).lowercased(), patch: name,
                x: Int(hole.window.minX) + frame.left,
                y: Int(fullHeight - hole.window.maxY) + frame.top, width: frame.width,
                height: frame.height),
            file: file)
    }

    private static func displayed(_ plane: Plane, gain: Float) -> Plane {
        var shown = plane
        for index in 0..<shown.values.count {
            shown.values[index] = index % 4 == 3 ? 1 : encoded(plane.values[index] * gain)
        }
        return shown
    }

    private static func copyTexture(
        into filled: inout Plane, from photo: Plane, around hole: Hole, gain: Float
    ) {
        let (width, height) = (hole.width, hole.height)
        let (block, step, reach, tries) = (32, 16, 600, 400)
        guard width > block + 2, height > block + 2 else { return }
        let shownFill = displayed(filled, gain: gain)
        let softFill = shownFill.blurred(2.5)
        let shownPhoto = displayed(photo, gain: gain)
        let softPhoto = shownPhoto.blurred(2.5)

        var clean = (0..<width * height).map { hole.cover[$0] == 0 && !hole.region[$0] }
        for _ in 0..<2 {
            var shrunk = clean
            for row in 1..<height - 1 {
                for column in 1..<width - 1 where !clean[row * width + column] {
                    shrunk[row * width + column - 1] = false
                    shrunk[row * width + column + 1] = false
                    shrunk[(row - 1) * width + column] = false
                    shrunk[(row + 1) * width + column] = false
                }
            }
            clean = shrunk
        }
        func mean(_ plane: Plane, _ left: Int, _ top: Int) -> [Float] {
            var sum: [Float] = [0, 0, 0]
            for row in stride(from: top, to: top + block, by: 4) {
                for column in stride(from: left, to: left + block, by: 4) {
                    for channel in 0..<3 {
                        sum[channel] += plane.values[(row * width + column) * 4 + channel]
                    }
                }
            }
            return sum.map { $0 / Float((block / 4) * (block / 4)) }
        }
        func every(_ left: Int, _ top: Int, _ test: (Int) -> Bool) -> Bool {
            for row in stride(from: top, to: top + block, by: 4) {
                for column in stride(from: left, to: left + block, by: 4)
                where !test(row * width + column) {
                    return false
                }
            }
            return true
        }
        let window = (0..<block * block).map { cell -> Float in
            sin(.pi * (Float(cell % block) + 0.5) / Float(block))
                * sin(.pi * (Float(cell / block) + 0.5) / Float(block))
        }
        var detail = [Float](repeating: 0, count: width * height * 3)
        var weight = [Float](repeating: 0, count: width * height)
        var random = Seeded(state: 11)
        for top in stride(from: 0, to: height - block, by: step) {
            for left in stride(from: 0, to: width - block, by: step) {
                guard !every(left, top, { !hole.region[$0] && hole.cover[$0] == 0 }) else { continue }
                let wanted = mean(softFill, left, top)
                var best: (left: Int, top: Int)?
                var bestScore = Float.infinity
                for _ in 0..<tries {
                    let fromLeft = min(
                        max(left + Int(random.uniform() * Float(2 * reach)) - reach, 0),
                        width - block - 1)
                    let fromTop = min(
                        max(top + Int(random.uniform() * Float(2 * reach)) - reach, 0),
                        height - block - 1)
                    guard every(fromLeft, fromTop, { clean[$0] }) else { continue }
                    let found = mean(softPhoto, fromLeft, fromTop)
                    let score = zip(found, wanted).reduce(0) { $0 + abs($1.0 - $1.1) }
                    if score < bestScore {
                        bestScore = score
                        best = (fromLeft, fromTop)
                    }
                }
                guard let best else { continue }
                for row in 0..<block {
                    for column in 0..<block {
                        let target = (top + row) * width + left + column
                        let source = (best.top + row) * width + best.left + column
                        let share = window[row * block + column]
                        for channel in 0..<3 {
                            detail[target * 3 + channel] +=
                                (shownPhoto.values[source * 4 + channel]
                                    - softPhoto.values[source * 4 + channel]) * share
                        }
                        weight[target] += share
                    }
                }
            }
        }
        for cell in 0..<width * height
        where (hole.region[cell] || hole.cover[cell] > 0) && weight[cell] > 0 {
            let share = max(hole.cover[cell], hole.region[cell] ? 1 : 0)
            for channel in 0..<3 {
                let soft = softFill.values[cell * 4 + channel]
                let own = shownFill.values[cell * 4 + channel] - soft
                let value = soft + detail[cell * 3 + channel] / weight[cell] * share + own * (1 - share)
                filled.values[cell * 4 + channel] = linear(min(max(value, 0), 1)) / gain
            }
        }
    }

    private static func addGrain(to filled: inout Plane, around hole: Hole, gain: Float) {
        let (width, height) = (hole.width, hole.height)
        let shown = displayed(filled, gain: gain)
        let soft = shown.blurred(1.5)
        var ring: [[Float]] = [[], [], []]
        var inside: [[Float]] = [[], [], []]
        hole.ring { cell in
            for channel in 0..<3 {
                ring[channel].append(shown.values[cell * 4 + channel] - soft.values[cell * 4 + channel])
            }
        }
        for cell in 0..<width * height where hole.region[cell] {
            for channel in 0..<3 {
                inside[channel].append(
                    shown.values[cell * 4 + channel] - soft.values[cell * 4 + channel])
            }
        }
        func spread(_ values: [Float]) -> Float {
            guard !values.isEmpty else { return 0 }
            let mean = values.reduce(0, +) / Float(values.count)
            return sqrt(values.reduce(0) { $0 + ($1 - mean) * ($1 - mean) } / Float(values.count))
        }
        let missing = (0..<3).map { channel -> Float in
            let (wanted, have) = (spread(ring[channel]), spread(inside[channel]))
            return sqrt(max(0, wanted * wanted - have * have))
        }
        var random = Seeded(state: 7)
        var noise = Plane(width: width, height: height)
        for cell in 0..<width * height {
            let value = random.gaussian()
            for channel in 0..<3 { noise.values[cell * 4 + channel] = value }
            noise.values[cell * 4 + 3] = 1
        }
        let shaped = noise.blurred(0.6)
        let level = spread(stride(from: 0, to: width * height, by: 7).map { shaped.values[$0 * 4] })
        guard level > 0 else { return }
        for cell in 0..<width * height where hole.region[cell] || hole.cover[cell] > 0 {
            let share = max(hole.cover[cell], hole.region[cell] ? 1 : 0)
            for channel in 0..<3 {
                let value =
                    shown.values[cell * 4 + channel]
                    + shaped.values[cell * 4] / level * missing[channel] * share
                filled.values[cell * 4 + channel] = linear(min(max(value, 0), 1)) / gain
            }
        }
    }
}

extension Renderer {
    public struct RemovalDraft: Encodable, Sendable {
        public let png: Data
        public let merges: [String]
        public let parts: Int
    }

    func removalPlan(for file: ImageFile, selections: [[Mask.Point]]) throws -> Fill.Plan {
        let kept = patches(of: file)
        guard kept.complete else { throw RemovalsNotDrawn() }
        let full = CGRect(origin: .zero, size: try uprightSize(of: file))
        let photo = try masker.brightPhoto(for: pixelStamp(of: file)) { try neutral(for: file) }
        let grid = photo.extent
        var picked = Fill.Grid(width: Int(grid.width), height: Int(grid.height))
        for points in selections where !points.isEmpty {
            let matte = Self.without(
                kept.drawn, in: try masker.found(in: photo, source: .click, points: points),
                fullLongEdge: max(full.width, full.height))
            picked.add(Fill.Grid(matte, in: grid).withoutSpecks())
        }
        let holes = kept.drawn.map { patch in
            (
                patch.removal,
                Fill.Grid(
                    patch.coverage(in: grid, scale: grid.width / full.width), in: grid, above: 0)
            )
        }
        return try Fill.plan(picked: picked, kept: holes, full: full)
    }

    public func removalDraft(
        file: ImageFile, edit: Edit, selections: [[Mask.Point]], maxPixel: Int
    ) throws -> RemovalDraft {
        let plan = try removalPlan(for: file, selections: selections)
        return RemovalDraft(
            png: try overlayPNG(of: plan.hole.image, framing: edit, maxPixel: maxPixel),
            merges: plan.groups.flatMap { $0.replaces.map(\.id) }, parts: plan.groups.count)
    }

    func fill(
        _ selections: [[Mask.Point]], in file: ImageFile, with model: MLModel,
        cancelled: () -> Bool
    ) throws -> (made: [Fill.Made], replaced: [Removal]) {
        let plan = try removalPlan(for: file, selections: selections)
        let replaced = plan.groups.flatMap(\.replaces)
        let stage = try linearStage(
            of: file,
            drawing: file.removals.list.filter { old in !replaced.contains { $0.id == old.id } })
        let made = try plan.groups.map { group in
            guard !cancelled() else { throw Fill.FillError.cancelled }
            guard let hole = Fill.Hole(group, in: plan) else {
                throw Fill.FillError.nothingToRemove
            }
            return try Fill.make(hole, from: stage, fullHeight: plan.full.height, with: model)
        }
        return (made, replaced)
    }
}
