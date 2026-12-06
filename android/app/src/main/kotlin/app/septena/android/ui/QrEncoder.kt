package app.septena.android.ui

import app.septena.transport.SignInQr

/**
 * A small QR encoder for short links, with no library: byte mode, error correction M, versions 1 to 3 (up to
 * 42 bytes, one block). The first run draws the link to every app with it (`firstRun.getUrl`, ADR 0076). The
 * backend (`pairQr.ts`) and the web (`qrcode-generator`) encode the same way, so the matrix matches theirs
 * module for module. Returns null for text that does not fit; the caller then shows the link alone.
 */
internal object QrEncoder {
    private class Version(val dataWords: Int, val ecWords: Int, val alignment: Int)

    private val versions = listOf(
        Version(dataWords = 16, ecWords = 10, alignment = 0),
        Version(dataWords = 28, ecWords = 16, alignment = 18),
        Version(dataWords = 44, ecWords = 26, alignment = 22),
    )

    private val exp = IntArray(256)
    private val log = IntArray(256)

    init {
        var x = 1
        for (i in 0 until 255) {
            exp[i] = x
            log[x] = i
            x = x shl 1
            if (x and 0x100 != 0) x = x xor 0x11d
        }
        exp[255] = exp[0]
    }

    private fun mul(a: Int, b: Int): Int = if (a == 0 || b == 0) 0 else exp[(log[a] + log[b]) % 255]

    fun encode(text: String): SignInQr? {
        val bytes = text.toByteArray(Charsets.UTF_8)
        val index = versions.indices.firstOrNull { bytes.size <= versions[it].dataWords - 2 } ?: return null
        val matrices = (0 until 8).map { build(bytes, index, it) }
        val best = matrices.minByOrNull { penalty(it) } ?: return null
        val n = best.size
        return SignInQr(n, BooleanArray(n * n) { best[it / n][it % n] })
    }

    private fun reedSolomon(data: List<Int>, ecWords: Int): List<Int> {
        var gen = listOf(1)
        for (i in 0 until ecWords) {
            val next = IntArray(gen.size + 1)
            for (j in gen.indices) {
                next[j] = next[j] xor gen[j]
                next[j + 1] = next[j + 1] xor mul(gen[j], exp[i])
            }
            gen = next.toList()
        }
        val rem = IntArray(ecWords)
        for (b in data) {
            val factor = b xor rem[0]
            for (i in 0 until ecWords - 1) rem[i] = rem[i + 1]
            rem[ecWords - 1] = 0
            for (i in 0 until ecWords) rem[i] = rem[i] xor mul(gen[i + 1], factor)
        }
        return rem.toList()
    }

    private fun build(bytes: ByteArray, versionIndex: Int, mask: Int): Array<BooleanArray> {
        val version = versions[versionIndex]
        val bits = ArrayList<Int>()
        fun put(value: Int, count: Int) {
            for (i in count - 1 downTo 0) bits.add((value shr i) and 1)
        }
        put(4, 4)
        put(bytes.size, 8)
        for (b in bytes) put(b.toInt() and 0xff, 8)
        var terminator = 0
        while (terminator < 4 && bits.size < version.dataWords * 8) {
            bits.add(0)
            terminator++
        }
        while (bits.size % 8 != 0) bits.add(0)
        val words = ArrayList<Int>()
        for (i in bits.indices step 8) {
            var v = 0
            for (j in 0 until 8) v = (v shl 1) or bits[i + j]
            words.add(v)
        }
        var pad = 0
        while (words.size < version.dataWords) {
            words.add(if (pad % 2 == 0) 0xec else 0x11)
            pad++
        }
        val all = words + reedSolomon(words, version.ecWords)
        val stream = ArrayList<Int>()
        for (w in all) for (i in 7 downTo 0) stream.add((w shr i) and 1)
        // Versions 2 and 3 end with 7 remainder bits.
        if (versionIndex > 0) repeat(7) { stream.add(0) }

        val n = 21 + 4 * versionIndex
        val dark = Array(n) { BooleanArray(n) }
        val reserved = Array(n) { BooleanArray(n) }
        fun set(r: Int, c: Int, v: Boolean) {
            dark[r][c] = v
            reserved[r][c] = true
        }
        fun finder(r0: Int, c0: Int) {
            for (r in -1..7) for (c in -1..7) {
                val rr = r0 + r
                val cc = c0 + c
                if (rr < 0 || rr >= n || cc < 0 || cc >= n) continue
                val on = r in 0..6 && c in 0..6 &&
                    (r == 0 || r == 6 || c == 0 || c == 6 || (r in 2..4 && c in 2..4))
                set(rr, cc, on)
            }
        }
        finder(0, 0)
        finder(0, n - 7)
        finder(n - 7, 0)
        for (i in 8 until n - 8) {
            set(6, i, i % 2 == 0)
            set(i, 6, i % 2 == 0)
        }
        if (version.alignment > 0) {
            for (r in -2..2) for (c in -2..2) {
                set(version.alignment + r, version.alignment + c, maxOf(Math.abs(r), Math.abs(c)) != 1)
            }
        }
        for (i in 0 until 9) {
            reserved[8][i] = true
            reserved[i][8] = true
        }
        for (i in 0 until 8) {
            reserved[8][n - 1 - i] = true
            reserved[n - 1 - i][8] = true
        }
        set(n - 8, 8, true)

        var k = 0
        var upward = true
        var right = n - 1
        while (right >= 1) {
            if (right == 6) right = 5
            for (i in 0 until n) {
                val r = if (upward) n - 1 - i else i
                for (j in 0 until 2) {
                    val c = right - j
                    if (reserved[r][c]) continue
                    val v = k < stream.size && stream[k] == 1
                    k++
                    dark[r][c] = v != masked(mask, r, c)
                }
            }
            upward = !upward
            right -= 2
        }

        // Format information: error correction M is 00 in the two high bits, then the mask.
        var rem = mask
        for (i in 0 until 10) rem = (rem shl 1) xor ((rem shr 9) * 0x537)
        val format = ((mask shl 10) or rem) xor 0x5412
        fun bit(i: Int) = ((format shr i) and 1) == 1
        for (i in 0..5) dark[i][8] = bit(i)
        dark[7][8] = bit(6)
        dark[8][8] = bit(7)
        dark[8][7] = bit(8)
        for (i in 9 until 15) dark[8][14 - i] = bit(i)
        for (i in 0 until 8) dark[8][n - 1 - i] = bit(i)
        for (i in 8 until 15) dark[n - 15 + i][8] = bit(i)
        return dark
    }

    private fun masked(mask: Int, r: Int, c: Int): Boolean = when (mask) {
        0 -> (r + c) % 2 == 0
        1 -> r % 2 == 0
        2 -> c % 3 == 0
        3 -> (r + c) % 3 == 0
        4 -> (r / 2 + c / 3) % 2 == 0
        5 -> (r * c) % 2 + (r * c) % 3 == 0
        6 -> ((r * c) % 2 + (r * c) % 3) % 2 == 0
        else -> ((r + c) % 2 + (r * c) % 3) % 2 == 0
    }

    /** The four standard penalty rules; the mask with the lowest score wins. */
    private fun penalty(d: Array<BooleanArray>): Int {
        val n = d.size
        var p = 0
        fun runs(get: (Int, Int) -> Boolean) {
            for (a in 0 until n) {
                var len = 1
                for (b in 1 until n) {
                    if (get(a, b) == get(a, b - 1)) {
                        len++
                    } else {
                        if (len >= 5) p += len - 2
                        len = 1
                    }
                }
                if (len >= 5) p += len - 2
            }
        }
        runs { a, b -> d[a][b] }
        runs { a, b -> d[b][a] }
        for (r in 0 until n - 1) for (c in 0 until n - 1) {
            val v = d[r][c]
            if (v == d[r][c + 1] && v == d[r + 1][c] && v == d[r + 1][c + 1]) p += 3
        }
        val finderLike = booleanArrayOf(true, false, true, true, true, false, true)
        fun finders(get: (Int, Int) -> Boolean) {
            for (a in 0 until n) for (b in 0..n - 7) {
                if ((0 until 7).any { get(a, b + it) != finderLike[it] }) continue
                val before = (1..4).all { b - it < 0 || !get(a, b - it) }
                val after = (1..4).all { b + 6 + it >= n || !get(a, b + 6 + it) }
                if (before || after) p += 40
            }
        }
        finders { a, b -> d[a][b] }
        finders { a, b -> d[b][a] }
        val count = d.sumOf { row -> row.count { it } }
        p += Math.abs(count * 20 - n * n * 10) / (n * n) * 10
        return p
    }
}
