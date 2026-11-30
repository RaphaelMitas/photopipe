import Accelerate
import CoreImage
import CryptoKit
import Foundation

struct Patch: Sendable {
    enum PatchError: Error {
        case unencodable
    }

    static let ring = 48
    private static let magic = Data("PPP1".utf8)
    private static let headerBytes = 12
    private static let halfOne: UInt16 = 0x3C00

    let width: Int
    let height: Int
    let color: Data
    let coverage: Data

    init?(file: Data, width: Int, height: Int) {
        guard file.count == Self.headerBytes + width * height * 8, file.prefix(4) == Self.magic,
            Self.dimension(in: file, at: 4) == width, Self.dimension(in: file, at: 8) == height
        else { return nil }
        self.width = width
        self.height = height
        var color = [UInt16](repeating: 0, count: width * height * 4)
        var coverage = [UInt16](repeating: 0, count: width * height)
        file.dropFirst(Self.headerBytes).withUnsafeBytes { bytes in
            let halves = bytes.bindMemory(to: UInt16.self)
            for pixel in 0..<width * height {
                color[pixel * 4] = halves[pixel * 4]
                color[pixel * 4 + 1] = halves[pixel * 4 + 1]
                color[pixel * 4 + 2] = halves[pixel * 4 + 2]
                color[pixel * 4 + 3] = Self.halfOne
                coverage[pixel] = halves[pixel * 4 + 3]
            }
        }
        self.color = color.withUnsafeBufferPointer { Data(buffer: $0) }
        self.coverage = coverage.withUnsafeBufferPointer { Data(buffer: $0) }
    }

    static func file(width: Int, height: Int, rgbCoverage: [Float]) throws -> Data {
        guard width > 0, height > 0, rgbCoverage.count == width * height * 4 else {
            throw PatchError.unencodable
        }
        var halves = [UInt16](repeating: 0, count: rgbCoverage.count)
        let converted = rgbCoverage.withUnsafeBufferPointer { floats in
            halves.withUnsafeMutableBufferPointer { halves in
                var source = vImage_Buffer(
                    data: UnsafeMutableRawPointer(mutating: floats.baseAddress), height: 1,
                    width: vImagePixelCount(floats.count), rowBytes: floats.count * 4)
                var destination = vImage_Buffer(
                    data: halves.baseAddress, height: 1, width: vImagePixelCount(halves.count),
                    rowBytes: halves.count * 2)
                return vImageConvert_PlanarFtoPlanar16F(&source, &destination, 0)
            }
        }
        guard converted == kvImageNoError else { throw PatchError.unencodable }
        var file = magic
        for side in [UInt32(width), UInt32(height)] {
            withUnsafeBytes(of: side.littleEndian) { file.append(contentsOf: $0) }
        }
        halves.withUnsafeBufferPointer { file.append(Data(buffer: $0)) }
        return file
    }

    static func name(of file: Data) -> String {
        SHA256.hash(data: file).map { String(format: "%02x", $0) }.joined()
    }

    private static func dimension(in file: Data, at offset: Int) -> Int {
        file.dropFirst(offset).prefix(4).enumerated().reduce(0) { $0 | Int($1.element) << ($1.offset * 8) }
    }

    private var size: CGSize { CGSize(width: width, height: height) }

    var colorImage: CIImage {
        CIImage(
            bitmapData: color, bytesPerRow: width * 8, size: size, format: .RGBAh, colorSpace: nil)
    }

    var coverageImage: CIImage {
        CIImage(
            bitmapData: coverage, bytesPerRow: width * 2, size: size, format: .Rh, colorSpace: nil)
    }
}

final class PatchShelf: @unchecked Sendable {
    private let lock = NSLock()
    private var patches: [String: (patch: Patch, used: Int)] = [:]
    private var fits: [String: [Float]] = [:]
    private var clock = 0
    private let byteLimit = 256 << 20
    private let fitLimit = 512

    func patch(for removal: Removal, besidePhotoAt path: String) -> Patch? {
        let key = "\(path)|\(removal.patch)"
        if let known = lock.withLock({ () -> Patch? in
            clock += 1
            patches[key]?.used = clock
            return patches[key]?.patch
        }) {
            return known.width == removal.width && known.height == removal.height ? known : nil
        }
        let url = Removals.patchURL(removal.patch, forImagePath: path)
        let expected = 12 + removal.width * removal.height * 8
        guard let handle = try? FileHandle(forReadingFrom: url),
            let file = try? handle.read(upToCount: expected + 1),
            Patch.name(of: file) == removal.patch,
            let patch = Patch(file: file, width: removal.width, height: removal.height)
        else { return nil }
        lock.withLock {
            clock += 1
            patches[key] = (patch, clock)
            var bytes = patches.values.reduce(0) { $0 + $1.patch.color.count }
            while bytes > byteLimit, let oldest = patches.min(by: { $0.value.used < $1.value.used }) {
                bytes -= oldest.value.patch.color.count
                patches.removeValue(forKey: oldest.key)
            }
        }
        return patch
    }

    func fit(for key: String, orMeasure measure: () -> [Float]) -> [Float] {
        if let known = lock.withLock({ fits[key] }) { return known }
        let measured = measure()
        lock.withLock {
            if fits.count >= fitLimit { fits.removeAll() }
            fits[key] = measured
        }
        return measured
    }
}

final class PatchStage: CIFilter {
    @objc dynamic var inputImage: CIImage?
    var turn: Int32 = 1
    var draw: (CIImage) -> CIImage = { $0 }

    override var outputImage: CIImage? {
        guard let inputImage else { return nil }
        let back: Int32 = turn == 6 ? 8 : turn == 8 ? 6 : turn
        return draw(inputImage.oriented(forExifOrientation: turn))
            .oriented(forExifOrientation: back)
    }
}

struct DrawnPatch {
    let removal: Removal
    let patch: Patch

    private static let reader = CIContext(options: [.cacheIntermediates: false])
    private static let identity: [Float] = [1, 0, 0, 0, 1, 0, 0, 0, 1]

    func frame(in extent: CGRect, scale: CGFloat) -> CGRect {
        CGRect(
            x: CGFloat(removal.x) * scale,
            y: extent.height - CGFloat(removal.y + removal.height) * scale,
            width: CGFloat(removal.width) * scale, height: CGFloat(removal.height) * scale)
    }

    private func placed(_ image: CIImage, in extent: CGRect, scale: CGFloat) -> CIImage {
        let frame = frame(in: extent, scale: scale)
        let sized =
            scale == 1
            ? image
            : image.clampedToExtent().applyingFilter(
                "CILanczosScaleTransform",
                parameters: [kCIInputScaleKey: scale, kCIInputAspectRatioKey: 1]
            ).cropped(to: CGRect(origin: .zero, size: frame.size))
        return sized.transformed(by: CGAffineTransform(translationX: frame.minX, y: frame.minY))
    }

    func coverage(in extent: CGRect, scale: CGFloat) -> CIImage {
        placed(patch.coverageImage, in: extent, scale: scale)
    }

    func drawn(over base: CIImage, scale: CGFloat, matrix: [Float] = identity) -> CIImage {
        func row(_ index: Int) -> CIVector {
            CIVector(
                x: CGFloat(matrix[index * 3]), y: CGFloat(matrix[index * 3 + 1]),
                z: CGFloat(matrix[index * 3 + 2]), w: 0)
        }
        let color = placed(patch.colorImage, in: base.extent, scale: scale).applyingFilter(
            "CIColorMatrix",
            parameters: ["inputRVector": row(0), "inputGVector": row(1), "inputBVector": row(2)])
        return color.applyingFilter(
            "CIBlendWithRedMask",
            parameters: [
                kCIInputBackgroundImageKey: base,
                kCIInputMaskImageKey: coverage(in: base.extent, scale: scale),
            ]
        ).cropped(to: base.extent)
    }

    func matrix(matching base: CIImage, scale: CGFloat) -> [Float] {
        let sigma = max(0.5, 3 * scale)
        func soft(_ image: CIImage) -> CIImage {
            image.clampedToExtent().applyingGaussianBlur(sigma: sigma)
        }
        let area = frame(in: base.extent, scale: scale).insetBy(dx: 2, dy: 2).integral
            .intersection(base.extent)
        guard area.width >= 1, area.height >= 1 else { return Self.identity }
        let outside = coverage(in: base.extent, scale: scale).applyingFilter(
            "CIColorMatrix",
            parameters: [
                "inputRVector": CIVector(x: -1_000_000, y: 0, z: 0, w: 0),
                "inputBiasVector": CIVector(x: 1, y: 0, z: 0, w: 0),
            ]
        ).applyingFilter("CIColorClamp")
        let kept = Self.pixels(of: soft(placed(patch.colorImage, in: base.extent, scale: scale)), in: area)
        let ring = Self.pixels(of: soft(outside), in: area)
        let now = Self.pixels(of: soft(base), in: area)

        var keptSquared = [Double](repeating: 0, count: 9)
        var nowByKept = [Double](repeating: 0, count: 9)
        var keptSum = [Double](repeating: 0, count: 3)
        var nowSum = [Double](repeating: 0, count: 3)
        var samples = 0
        for pixel in 0..<Int(area.width) * Int(area.height) where ring[pixel * 4] > 0.999 {
            let was = (0..<3).map { Double(kept[pixel * 4 + $0]) }
            let found = (0..<3).map { Double(now[pixel * 4 + $0]) }
            guard let brightest = was.max(), brightest < 1 else { continue }
            samples += 1
            for row in 0..<3 {
                keptSum[row] += was[row]
                nowSum[row] += found[row]
                for column in 0..<3 {
                    keptSquared[row * 3 + column] += was[row] * was[column]
                    nowByKept[row * 3 + column] += found[row] * was[column]
                }
            }
        }
        guard samples > 0, keptSum.allSatisfy({ $0 > 0 }) else { return Self.identity }
        let gains = (0..<3).map { nowSum[$0] / keptSum[$0] }
        guard samples >= 50 else {
            return [Float(gains[0]), 0, 0, 0, Float(gains[1]), 0, 0, 0, Float(gains[2])]
        }
        let pull = 0.001 * (keptSquared[0] + keptSquared[4] + keptSquared[8]) / 3
        for axis in 0..<3 {
            keptSquared[axis * 4] += pull
            nowByKept[axis * 4] += pull * gains[axis]
        }
        guard let inverse = Self.inverted(keptSquared) else { return Self.identity }
        return (0..<9).map { cell in
            let (row, column) = (cell / 3, cell % 3)
            return Float((0..<3).reduce(0) { $0 + nowByKept[row * 3 + $1] * inverse[$1 * 3 + column] })
        }
    }

    private static func pixels(of image: CIImage, in area: CGRect) -> [Float] {
        var pixels = [Float](repeating: 0, count: Int(area.width) * Int(area.height) * 4)
        reader.render(
            image, toBitmap: &pixels, rowBytes: Int(area.width) * 16, bounds: area, format: .RGBAf,
            colorSpace: nil)
        return pixels
    }

    private static func inverted(_ m: [Double]) -> [Double]? {
        let (a, b, c, d, e, f, g, h, i) = (m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8])
        let determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
        guard abs(determinant) > 1e-18 else { return nil }
        return [
            (e * i - f * h), (c * h - b * i), (b * f - c * e),
            (f * g - d * i), (a * i - c * g), (c * d - a * f),
            (d * h - e * g), (b * g - a * h), (a * e - b * d),
        ].map { $0 / determinant }
    }
}
