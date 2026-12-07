import ExpoModulesCore
import Foundation

public final class JAgentDeskCompressionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("JAgentDeskCompression")

    AsyncFunction("deflateRaw") { (input: Data, _: Int?) throws -> Data in
      try DeflateRawCodec.deflate(input)
    }

    AsyncFunction("inflateRaw") { (input: Data, maxOutputBytes: Int) throws -> Data in
      try DeflateRawCodec.inflate(input, maxOutputBytes: maxOutputBytes)
    }
  }
}
