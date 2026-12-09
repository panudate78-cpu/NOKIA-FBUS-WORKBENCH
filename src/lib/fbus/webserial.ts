/** Minimal Web Serial typings (the API is not in lib.dom yet). */

export interface SerialOpenOptions {
  baudRate: number;
  dataBits?: number;
  stopBits?: number;
  parity?: "none" | "even" | "odd";
  bufferSize?: number;
  flowControl?: "none" | "hardware";
}

export interface SerialSignals {
  dataTerminalReady?: boolean;
  requestToSend?: boolean;
  break?: boolean;
}

export interface SerialInputSignals {
  clearToSend: boolean;
  dataCarrierDetect: boolean;
  dataSetReady: boolean;
  ringIndicator: boolean;
}

export interface SerialPortInfoLike {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: SerialOpenOptions): Promise<void>;
  close(): Promise<void>;
  setSignals(signals: SerialSignals): Promise<void>;
  getSignals?(): Promise<SerialInputSignals>;
  getInfo(): SerialPortInfoLike;
  forget?(): Promise<void>;
}

export interface SerialLike {
  requestPort(options?: {
    filters?: { usbVendorId?: number; usbProductId?: number }[];
  }): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
}

export function getSerial(): SerialLike | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & { serial?: SerialLike };
  return nav.serial ?? null;
}

export function isSerialSupported(): boolean {
  return getSerial() !== null;
}

export function describePort(port: SerialPortLike): string {
  try {
    const info = port.getInfo();
    if (info.usbVendorId !== undefined) {
      const v = info.usbVendorId.toString(16).padStart(4, "0");
      const p = (info.usbProductId ?? 0).toString(16).padStart(4, "0");
      return `USB ${v}:${p}`;
    }
  } catch {
    /* ignore */
  }
  return "Serial port (COM / ttyUSB)";
}
