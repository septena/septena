package app.septena.desktop

import androidx.compose.ui.graphics.toComposeImageBitmap
import app.septena.transport.SeptenaSupportClient
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.awt.image.BufferedImage
import java.util.Random

/** The screenshot on a Contact Support message (docs/SUPPORT_SPEC.md §11.1): PNG, then JPEG, then too large. */
class DesktopScreenshotTest {
    private fun noise(width: Int, height: Int): androidx.compose.ui.graphics.ImageBitmap {
        val image = BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB)
        val random = Random(7)
        for (y in 0 until height) for (x in 0 until width) image.setRGB(x, y, 0xFF000000.toInt() or random.nextInt(0x1000000))
        return image.toComposeImageBitmap()
    }

    @Test fun aSmallPictureStaysPng() = runBlocking {
        val shot = encodeDesktopScreenshot(BufferedImage(200, 100, BufferedImage.TYPE_INT_ARGB).toComposeImageBitmap())
        assertNotNull(shot)
        assertEquals("image/png", shot!!.type)
        assertTrue(shot.bytes.size in 1..SeptenaSupportClient.SCREENSHOT_MAX_BYTES)
    }

    @Test fun aPngOverTheLimitFallsBackToJpeg() = runBlocking {
        val shot = encodeDesktopScreenshot(noise(1600, 1200))
        assertNotNull(shot)
        assertEquals("image/jpeg", shot!!.type)
        assertTrue(shot.bytes.size in 1..SeptenaSupportClient.SCREENSHOT_MAX_BYTES)
    }

    @Test fun aPictureOverTheLimitInBothFormatsIsRefused() = runBlocking {
        assertNull(encodeDesktopScreenshot(noise(4000, 3000)))
    }
}
