import qrcode from "qrcode-generator";

/**
 * The QR module matrix for `text`, in the shape `POST /v1/auth/device/start` returns and `QrCode` draws:
 * `size` modules per side and `modules`, size×size characters row by row, "1" dark and "0" light. Same
 * encoder and settings as the backend (`backend/src/shadow/pairQr.ts`), for QR codes the web makes itself
 * (the first run's link to every app, ADR 0076).
 */
export function qrMatrix(text: string): { size: number; modules: string } {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const size = qr.getModuleCount();
  let modules = "";
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) modules += qr.isDark(r, c) ? "1" : "0";
  }
  return { size, modules };
}
