from math import hypot
from pathlib import Path
import struct
import zlib

size = 256
dark = (24, 33, 15, 255)
green = (201, 243, 110, 255)

def rounded(x, y, left, top, right, bottom, radius):
    center_x = max(left + radius, min(right - radius, x))
    center_y = max(top + radius, min(bottom - radius, y))
    return hypot(x - center_x, y - center_y) <= radius

def pixel(x, y):
    background = green if rounded(x, y, 8, 8, 248, 248, 52) else (0, 0, 0, 0)
    if rounded(x, y, 52, 105, 204, 190, 15) and not (104 < x < 155 and abs(y - 149) < (155 - x) * 0.56):
        return dark
    skew_y = y + (x - 122) * 0.24
    if rounded(x, skew_y, 53, 66, 203, 101, 9) and (x + skew_y * 0.50) % 42 > 9:
        return dark
    return background

def save():
    pixels = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            subsamples = [pixel(x + t, y + u) for t in (0.25, 0.75) for u in (0.25, 0.75)]
            row.extend(sum(sample[i] for sample in subsamples) // 4 for i in range(4))
        pixels.append(row)
    def chunk(tag, payload):
        return struct.pack('>I', len(payload)) + tag + payload + struct.pack('>I', zlib.crc32(tag + payload))
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(b''.join(pixels), 9)) + chunk(b'IEND', b'')
    header = struct.pack('<HHHBBBBHHII', 0, 1, 1, 0, 0, 0, 0, 1, 32, len(png), 22)
    Path('build/icon.ico').write_bytes(header + png)

if __name__ == '__main__':
    save()
