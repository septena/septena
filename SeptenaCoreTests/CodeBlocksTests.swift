import Foundation
import Testing

/// Runs `registry/shell-conformance/code-blocks.json` against `CodeBlocks`
/// (issue #1918). Web (`web/test/codeBlocks.test.ts`) and Kotlin
/// (`CodeBlocksTest` / `CodeBlocksConformanceTest`) run the exact same file.
@Suite struct CodeBlocksTests {
  private struct Fixture: Decodable {
    struct Block: Decodable, Equatable {
      let kind: String
      let text: String?
      let language: String?
      let code: String?
    }

    struct CopyableFenced: Decodable, Equatable {
      let language: String?
      let code: String
    }

    struct InlineSeg: Decodable, Equatable {
      let kind: String
      let text: String?
      let code: String?
    }

    struct Case: Decodable {
      let name: String
      let input: String
      let blocks: [Block]
      let copyableFenced: [CopyableFenced]
      let inlineCodes: [String]
      let inlineSegments: [InlineSeg]?
    }

    let version: Int
    let cases: [Case]
  }

  private static func loadFixture() throws -> Fixture {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .appendingPathComponent("registry/shell-conformance/code-blocks.json")
    return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
  }

  @Test func goldenVectorsPass() throws {
    let fixture = try Self.loadFixture()
    #expect(fixture.version == 1)
    #expect(!fixture.cases.isEmpty)

    for c in fixture.cases {
      let actualBlocks: [Fixture.Block] = CodeBlocks.parseBlocks(c.input).map { seg in
        switch seg {
        case .text(let t):
          return Fixture.Block(kind: "text", text: t, language: nil, code: nil)
        case .fenced(let b):
          return Fixture.Block(kind: "fenced", text: nil, language: b.language, code: b.code)
        }
      }
      #expect(actualBlocks == c.blocks, "\(c.name): blocks")

      let actualCopyable: [Fixture.CopyableFenced] = CodeBlocks.copyableFencedBlocks(in: c.input).map {
        Fixture.CopyableFenced(language: $0.language, code: $0.code)
      }
      #expect(actualCopyable == c.copyableFenced, "\(c.name): copyableFenced")

      let actualInline = CodeBlocks.inlineCodes(in: c.input)
      #expect(actualInline == c.inlineCodes, "\(c.name): inlineCodes")

      if let expectedInlineSegs = c.inlineSegments {
        let actualInlineSegs: [Fixture.InlineSeg] = CodeBlocks.parseInline(c.input).map { seg in
          switch seg {
          case .text(let t):
            return Fixture.InlineSeg(kind: "text", text: t, code: nil)
          case .code(let code):
            return Fixture.InlineSeg(kind: "code", text: nil, code: code)
          }
        }
        #expect(actualInlineSegs == expectedInlineSegs, "\(c.name): inlineSegments")
      }
    }
  }

  @Test func fencedBlockRangesMatchStoredText() {
    let raw = "Before\n```bash\necho hi\n```\nAfter"
    let ranges = CodeBlocks.fencedBlockRanges(in: raw)
    #expect(ranges.count == 1)
    let ns = raw as NSString
    #expect(ns.substring(with: ranges[0].openingFenceRange) == "```bash")
    #expect(ns.substring(with: ranges[0].closingFenceRange) == "```")
    #expect(ranges[0].block == FencedCodeBlock(language: "bash", code: "echo hi"))
  }
}
