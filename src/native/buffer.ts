import { Buffer } from "buffer";

const subarray = Buffer.prototype.subarray;

if (!Buffer.isBuffer(Buffer.alloc(1).subarray(0, 1)))
{
    // Telegram's binary reader decodes Buffer views as UTF-8. Hermes can return a plain Uint8Array here.
    Object.defineProperty(Buffer.prototype, "subarray", {
        configurable: true,
        writable: true,
        value(this: Buffer, start?: number, end?: number)
        {
            const view = subarray.call(this, start, end);
            return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
        },
    });
}
