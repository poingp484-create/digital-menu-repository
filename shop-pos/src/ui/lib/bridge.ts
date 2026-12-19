// Typed access to the desktop bridge exposed by the Electron preload script (window.shoppos).
// When the UI runs in an ordinary browser the bridge is absent and features degrade gracefully.

export interface BtDevice { deviceId: string; deviceName: string }
export interface SerialPortChoice { portId: string; portName: string; displayName?: string; vendorId?: string; productId?: string }
export interface SystemPrinter { name: string; displayName: string; isDefault: boolean; status?: number }

export interface ShopPosBridge {
  appKind: 'server' | 'terminal';
  version: string;
  bluetooth: {
    onDeviceList(cb: (devices: BtDevice[]) => void): () => void;
    select(deviceId: string): void;
    cancel(): void;
    setPreferred(deviceId: string | null): void;
  };
  serial: {
    onPortList(cb: (ports: SerialPortChoice[]) => void): () => void;
    select(portId: string): void;
    cancel(): void;
    setPreferred(portName: string | null): void;
    /** Re-acquires the saved port by name without a click (desktop app only). */
    acquire?(portName: string): Promise<{ ok: boolean; error?: string }>;
  };
  printers: {
    list(): Promise<SystemPrinter[]>;
    printHtml(deviceName: string, html: string, widthMm: number, heightMm: number): Promise<{ ok: boolean; error?: string }>;
  };
  terminal?: {
    getConfig(): Promise<{ serverUrl: string | null; deviceName: string | null; paired: boolean }>;
    discover(): Promise<{ url: string; shop: string; version: string }[]>;
    pair(serverUrl: string, code: string, name: string): Promise<{ ok: boolean; error?: string; register?: string | null }>;
    test(serverUrl: string): Promise<{ ok: boolean; error?: string; shop?: string }>;
    reset(): Promise<void>;
    openPos(): void;
  };
  server?: {
    openPos(): void;
    openDataFolder(): void;
    info(): Promise<{ dataDir: string; port: number }>;
  };
}

declare global {
  interface Window {
    shoppos?: ShopPosBridge;
    __shopposSerialAcquire?: () => Promise<true | string>;
    __shopposAcquiredPort?: SerialPort | null;
  }
}

export const bridge: ShopPosBridge | undefined = typeof window !== 'undefined' ? window.shoppos : undefined;
