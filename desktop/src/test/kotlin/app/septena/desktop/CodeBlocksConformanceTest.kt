package app.septena.desktop

import app.septena.core.CodeBlockSegment
import app.septena.core.CodeBlocks
import app.septena.core.CodeInlineSegment
import app.septena.core.FencedCodeBlock
import app.septena.core.JsonValue
import app.septena.core.longValue
import app.septena.core.stringValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Runs `registry/shell-conformance/code-blocks.json` on the desktop JVM test suite (issue #1918). */
class CodeBlocksConformanceTest {
    private fun locateFixture(): File {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val candidate = File(dir, "registry/shell-conformance/code-blocks.json")
            if (candidate.isFile) return candidate
            dir = dir.parentFile
        }
        error("Could not locate registry/shell-conformance/code-blocks.json")
    }

    @Test
    fun goldenVectorsPass() {
        val fixture = JsonValue.parse(locateFixture().readText()) as JsonValue.ObjectValue
        assertEquals(1L, fixture.fields["version"].longValue())
        val cases = (fixture.fields["cases"] as JsonValue.ArrayValue).values
        assertTrue(cases.isNotEmpty())

        for (rawCase in cases) {
            val obj = rawCase as JsonValue.ObjectValue
            val name = obj.fields["name"].stringValue().orEmpty()
            val input = obj.fields["input"].stringValue().orEmpty()

            val expectedBlocks = (obj.fields["blocks"] as JsonValue.ArrayValue).values.map { item ->
                val b = item as JsonValue.ObjectValue
                when (val kind = b.fields["kind"].stringValue()) {
                    "text" -> CodeBlockSegment.Text(b.fields["text"].stringValue().orEmpty())
                    "fenced" -> CodeBlockSegment.Fenced(
                        FencedCodeBlock(
                            language = b.fields["language"].stringValue(),
                            code = b.fields["code"].stringValue().orEmpty(),
                        ),
                    )
                    else -> error("$name: unknown block kind $kind")
                }
            }
            assertEquals("$name: blocks", expectedBlocks, CodeBlocks.parseBlocks(input))

            val expectedCopyable = (obj.fields["copyableFenced"] as JsonValue.ArrayValue).values.map { item ->
                val b = item as JsonValue.ObjectValue
                FencedCodeBlock(
                    language = b.fields["language"].stringValue(),
                    code = b.fields["code"].stringValue().orEmpty(),
                )
            }
            assertEquals("$name: copyableFenced", expectedCopyable, CodeBlocks.copyableFencedBlocks(input))

            val expectedInline = (obj.fields["inlineCodes"] as JsonValue.ArrayValue).values.map {
                it.stringValue().orEmpty()
            }
            assertEquals("$name: inlineCodes", expectedInline, CodeBlocks.inlineCodes(input))

            val expectedInlineSegsRaw = obj.fields["inlineSegments"] as? JsonValue.ArrayValue
            if (expectedInlineSegsRaw != null) {
                val expectedInlineSegs = expectedInlineSegsRaw.values.map { item ->
                    val seg = item as JsonValue.ObjectValue
                    when (val kind = seg.fields["kind"].stringValue()) {
                        "text" -> CodeInlineSegment.Text(seg.fields["text"].stringValue().orEmpty())
                        "code" -> CodeInlineSegment.Code(seg.fields["code"].stringValue().orEmpty())
                        else -> error("$name: unknown inline kind $kind")
                    }
                }
                assertEquals("$name: inlineSegments", expectedInlineSegs, CodeBlocks.parseInline(input))
            }
        }
    }
}
