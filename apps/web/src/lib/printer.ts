import type { Receipt } from '../api';
import { buildDrawerKickEscPos, buildReceiptEscPos } from './escpos';
import type { ReceiptTemplate } from './receipt/template';
import type { PrinterTransport } from '../state/prefs';

type SerialPortLike = {
  open(opts: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable: WritableStream<Uint8Array> | null;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
};
type UsbDeviceLike = {
  opened: boolean;
  productName?: string;
  configuration: { interfaces: Array<{ interfaceNumber: number; alternates: Array<{ endpoints: Array<{ direction: string; type: string; endpointNumber: number }> }> }> } | null;
  open(): Promise<void>;
  selectConfiguration(config: number): Promise<void>;
  claimInterface(iface: number): Promise<void>;
  transferOut(endpoint: number, data: BufferSource): Promise<unknown>;
  close(): Promise<void>;
};

let activeSerialPort: SerialPortLike | null = null;
let activeUsbDevice: UsbDeviceLike | null = null;

export function printerCapabilities() {
  const nav = typeof navigator !== 'undefined' ? (navigator as unknown as { serial?: unknown; usb?: unknown }) : undefined;
  return {
    webSerial: Boolean(nav?.serial),
    webUsb: Boolean(nav?.usb),
  };
}

export function pairedPrinterLabel(): string | null {
  if (activeSerialPort) return 'Serial thermal printer paired';
  if (activeUsbDevice) return activeUsbDevice.productName ? `USB: ${activeUsbDevice.productName}` : 'USB thermal printer paired';
  return null;
}

export async function disconnectHardwarePrinter(): Promise<void> {
  if (activeSerialPort) {
    try { await activeSerialPort.close(); } catch { /* ignore */ }
    activeSerialPort = null;
  }
  if (activeUsbDevice) {
    try { await activeUsbDevice.close(); } catch { /* ignore */ }
    activeUsbDevice = null;
  }
}

export async function pairSerialPrinter(): Promise<string> {
  const nav = navigator as unknown as { serial?: { requestPort(): Promise<SerialPortLike> } };
  if (!nav.serial) throw new Error('WebSerial is not supported in this browser. Use Chromium (Chrome/Edge) or Browser Print.');
  const port = await nav.serial.requestPort();
  activeSerialPort = port;
  return 'Serial thermal printer paired';
}

export async function pairUsbPrinter(): Promise<string> {
  const nav = navigator as unknown as { usb?: { requestDevice(opts: { filters: unknown[] }): Promise<UsbDeviceLike> } };
  if (!nav.usb) throw new Error('WebUSB is not supported in this browser. Use Chromium (Chrome/Edge) or Browser Print.');
  const device = await nav.usb.requestDevice({ filters: [] });
  activeUsbDevice = device;
  return device.productName ? `USB: ${device.productName}` : 'USB thermal printer paired';
}

async function writeSerial(bytes: Uint8Array): Promise<void> {
  if (!activeSerialPort) {
    await pairSerialPrinter();
  }
  const port = activeSerialPort!;
  if (!port.writable) {
    await port.open({ baudRate: 9600 });
  }
  const writer = port.writable!.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

async function writeUsb(bytes: Uint8Array): Promise<void> {
  if (!activeUsbDevice) {
    await pairUsbPrinter();
  }
  const dev = activeUsbDevice!;
  if (!dev.opened) await dev.open();
  if (!dev.configuration) await dev.selectConfiguration(1);
  let outEndpoint: number | null = null;
  let ifaceNum = 0;
  for (const iface of dev.configuration?.interfaces ?? []) {
    for (const alt of iface.alternates) {
      const ep = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
      if (ep) { ifaceNum = iface.interfaceNumber; outEndpoint = ep.endpointNumber; break; }
    }
    if (outEndpoint !== null) break;
  }
  if (outEndpoint === null) throw new Error('No bulk-out ESC/POS endpoint found on USB device.');
  await dev.claimInterface(ifaceNum);
  await dev.transferOut(outEndpoint, bytes as unknown as BufferSource);
}

export async function sendEscPos(transport: PrinterTransport, bytes: Uint8Array): Promise<void> {
  if (transport === 'serial') return writeSerial(bytes);
  if (transport === 'usb') return writeUsb(bytes);
  throw new Error('Select Serial or USB thermal printer in Settings first.');
}

export async function printEscPosReceipt(
  receipt: Receipt,
  fmt: (minor: number) => string,
  opts: { transport: PrinterTransport; widthCols: 32 | 48; openDrawer?: boolean; demo?: boolean; template?: ReceiptTemplate }
): Promise<void> {
  if (opts.transport === 'browser') {
    window.print();
    return;
  }
  const bytes = buildReceiptEscPos(receipt, fmt, {
    widthCols: opts.widthCols,
    openDrawer: opts.openDrawer,
    demo: opts.demo,
    template: opts.template,
  });
  await sendEscPos(opts.transport, bytes);
}

export async function kickCashDrawerHardware(transport: PrinterTransport): Promise<void> {
  if (transport === 'browser') return;
  await sendEscPos(transport, buildDrawerKickEscPos());
}
