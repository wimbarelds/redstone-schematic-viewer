import { describe, expect, it } from "vite-plus/test";
import { createZip } from "./zip";

describe("createZip", () => {
  it("produces a valid uncompressed ZIP archive preserving folder paths and contents", () => {
    const zip = createZip([
      { path: "components/my-clock.txt", content: "# My clock\n" },
      { path: "modules/sorter/fast.txt", content: "# Fast sorter\n" },
    ]);
    const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // Local file header signature PK\x03\x04
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    // End of central directory signature PK\x05\x06 at tail - 22
    const eocdOff = zip.length - 22;
    expect(dv.getUint32(eocdOff, true)).toBe(0x06054b50);
    // Entry count = 2
    expect(dv.getUint16(eocdOff + 10, true)).toBe(2);

    const ascii = new TextDecoder().decode(zip);
    expect(ascii).toContain("components/my-clock.txt");
    expect(ascii).toContain("modules/sorter/fast.txt");
    expect(ascii).toContain("# My clock\n");
    expect(ascii).toContain("# Fast sorter\n");
  });
});
