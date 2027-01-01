package app.septena.core

import java.io.File

/** Runs `registry/shell-conformance/code-blocks.json` against [CodeBlocks] (issue #1918). */
class CodeBlocksTest {
    private fun locateFixture(): File {
        var dir: File? = File(System.getProperty("user.dir")).canonicalFile
        repeat(6) {
            val candidate = File(dir, "registry/shell-conformance/code-blocks.json")
            if (candidate.isFile) return candidate
            dir = dir?.parentFile
        }
        error("Could not locate registry/shell-conformance/code-blocks.json")
    }

    fun conformanceVectors() {
        val fixture = JsonValue.parse(locateFixture().readText()).asObject()
        assertEquals(1L, fixture.longAt("version"), "code-blocks.json version")
        val cases = fixture.arrayAt("cases")
        check(cases.isNotEmpty()) { "code-blocks.json has no cases" }

        for (rawCase in cases) {
            val obj = rawCase.asObject()
            val name = obj.requiredString("name")
            val input = obj.requiredString("input")

            val expectedBlocks = obj.arrayAt("blocks").map { item ->
                val b = item.asObject()
                when (val kind = b.requiredString("kind")) {
                    "text" -> CodeBlockSegment.Text(b.requiredString("text"))
                    "fenced" -> CodeBlockSegment.Fenced(
                        FencedCodeBlock(
                            language = b.stringAt("language"),
                            code = b.requiredString("code"),
                        ),
                    )
                    else -> error("$name: unknown block kind $kind")
                }
            }
            assertEquals(expectedBlocks, CodeBlocks.parseBlocks(input), "$name: blocks")

            val expectedCopyable = obj.arrayAt("copyableFenced").map { item ->
                val b = item.asObject()
                FencedCodeBlock(
                    language = b.stringAt("language"),
                    code = b.requiredString("code"),
                )
            }
            assertEquals(expectedCopyable, CodeBlocks.copyableFencedBlocks(input), "$name: copyableFenced")

            val expectedInline = obj.stringListAt("inlineCodes")
            assertEquals(expectedInline, CodeBlocks.inlineCodes(input), "$name: inlineCodes")

            val expectedInlineSegsRaw = obj.fields["inlineSegments"] as? JsonValue.ArrayValue
            if (expectedInlineSegsRaw != null) {
                val expectedInlineSegs = expectedInlineSegsRaw.values.map { item ->
                    val seg = item.asObject()
                    when (val kind = seg.requiredString("kind")) {
                        "text" -> CodeInlineSegment.Text(seg.requiredString("text"))
                        "code" -> CodeInlineSegment.Code(seg.requiredString("code"))
                        else -> error("$name: unknown inline kind $kind")
                    }
                }
                assertEquals(expectedInlineSegs, CodeBlocks.parseInline(input), "$name: inlineSegments")
            }
        }
        println("CodeBlocks: ${cases.size} cases passed")
    }
}
