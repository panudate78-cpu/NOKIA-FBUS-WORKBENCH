/**
 * DCT3 "security / service" command family (FBUS message type 0x40).
 *
 * Block layout is `00 01 <cmd> <args...>` — confirmed against a real gnokii
 * trace:  sent 0x40 / 00 01 64 01  → received 0x40 / 01 01 64 02 01 4c 0d …
 * ("Extended commands enabled").
 *
 * This family is how you read the permanent memory / EEPROM-resident factory
 * data on a 7110 / 6210 / 61xx: product code, order number, serial number,
 * original IMEI, HW version, manufacture date, MCU checksum, PPM, product
 * profile settings and SIM-lock counters all live there.
 *
 * Most of these need extended commands to be enabled first (0x64 0x01).
 */

export type PmValueKind = "text" | "hex" | "pps" | "simlock" | "version";

export interface ServiceCommand {
  key: string;
  label: string;
  /** bytes after the `00 01` prefix */
  cmd: number[];
  kind: PmValueKind;
  /** number of leading bytes of the reply body to skip before the value */
  skip: number;
  group: "identity" | "factory" | "software" | "hardware" | "security";
  note?: string;
  needsUnlock: boolean;
}

/** `00 01 64 01` — must be sent before most of the reads below. */
export const ENABLE_EXTENDED: number[] = [0x64, 0x01];
export const DISABLE_EXTENDED: number[] = [0x64, 0x00];

/**
 * Reply body looks like `00 01 <cmd bytes…> <status> <value…>`; `skip` counts
 * from the start of the body (which already begins with the `00 01` prefix).
 */
export const SERVICE_COMMANDS: ServiceCommand[] = [
  {
    key: "pm_imei",
    label: "IMEI (service read)",
    cmd: [0x66],
    kind: "text",
    skip: 4,
    group: "identity",
    note: "0x40/0x66 → { 0x66, 0x01, IMEI, 0x00 }",
    needsUnlock: true,
  },
  {
    key: "pm_imei_original",
    label: "Original IMEI (factory)",
    cmd: [0xcc, 0x01],
    kind: "text",
    skip: 4,
    group: "identity",
    note: "0x40/0xCC 0x01 — the IMEI burnt in at the factory.",
    needsUnlock: true,
  },
  {
    key: "pm_phone_info",
    label: "Phone info (V / date / model)",
    cmd: [0xc8, 0x01],
    kind: "version",
    skip: 5,
    group: "software",
    note: "0x40/0xC8 0x01 — repeatable version string, works when 0xD1 is ignored.",
    needsUnlock: true,
  },
  {
    key: "pm_mcu_checksum",
    label: "MCU software checksum",
    cmd: [0xc8, 0x02],
    kind: "hex",
    skip: 5,
    group: "software",
    needsUnlock: true,
  },
  {
    key: "pm_dsp_ext",
    label: "DSP external software",
    cmd: [0xc7, 0x03],
    kind: "text",
    skip: 5,
    group: "software",
    needsUnlock: true,
  },
  {
    key: "pm_hw_version",
    label: "Hardware version",
    cmd: [0xc8, 0x05],
    kind: "text",
    skip: 5,
    group: "hardware",
    needsUnlock: true,
  },
  {
    key: "pm_dsp_int",
    label: "DSP internal software",
    cmd: [0xc8, 0x09],
    kind: "hex",
    skip: 5,
    group: "software",
    needsUnlock: true,
  },
  {
    key: "pm_pci",
    label: "PCI version",
    cmd: [0xc8, 0x0b],
    kind: "text",
    skip: 5,
    group: "hardware",
    needsUnlock: true,
  },
  {
    key: "pm_asic",
    label: "System ASIC",
    cmd: [0xc8, 0x0c],
    kind: "text",
    skip: 5,
    group: "hardware",
    needsUnlock: true,
  },
  {
    key: "pm_cobba",
    label: "COBBA",
    cmd: [0xc8, 0x0d],
    kind: "text",
    skip: 5,
    group: "hardware",
    needsUnlock: true,
  },
  {
    key: "pm_ppm_version",
    label: "PPM version string",
    cmd: [0xc8, 0x10],
    kind: "version",
    skip: 5,
    group: "software",
    needsUnlock: true,
  },
  {
    key: "pm_ppm_info",
    label: "PPM info (B / C / …)",
    cmd: [0xc8, 0x12],
    kind: "text",
    skip: 5,
    group: "software",
    needsUnlock: true,
  },
  {
    key: "pm_product_code",
    label: "Product code",
    cmd: [0xca, 0x01],
    kind: "text",
    skip: 5,
    group: "factory",
    needsUnlock: true,
  },
  {
    key: "pm_order_number",
    label: "Order number",
    cmd: [0xca, 0x02],
    kind: "text",
    skip: 5,
    group: "factory",
    needsUnlock: true,
  },
  {
    key: "pm_serial_number",
    label: "Production serial number",
    cmd: [0xca, 0x03],
    kind: "text",
    skip: 5,
    group: "factory",
    needsUnlock: true,
  },
  {
    key: "pm_basic_product_code",
    label: "Basic product code",
    cmd: [0xca, 0x04],
    kind: "text",
    skip: 5,
    group: "factory",
    needsUnlock: true,
  },
  {
    key: "pm_manufacture_month",
    label: "Manufacture month",
    cmd: [0xcc, 0x02],
    kind: "text",
    skip: 5,
    group: "factory",
    needsUnlock: true,
  },
  {
    key: "pm_purchase_date",
    label: "Purchase date",
    cmd: [0xcc, 0x04],
    kind: "text",
    skip: 5,
    group: "factory",
    needsUnlock: true,
  },
  {
    key: "pm_product_profile",
    label: "Product profile settings (PPS)",
    cmd: [0x6a],
    kind: "pps",
    skip: 3,
    group: "security",
    note: "4 raw permanent-memory configuration bytes.",
    needsUnlock: true,
  },
  {
    key: "pm_simlock",
    label: "SIM lock info",
    cmd: [0x8a, 0x00],
    kind: "simlock",
    skip: 3,
    group: "security",
    note: "0x40/0x8A → lock types, closed locks and the four lock counters.",
    needsUnlock: true,
  },
];

export interface SimlockInfo {
  typesUser: boolean[];
  closed: boolean[];
  counters: number[];
  allOpen: boolean;
  closedCount: number;
  raw: string;
}

/**
 * Reply: { 0x8a, 0x00, 0x01, lockstype, locksclosed, 0x00, 0x00,
 *          locksinfo(lock1,4,2,3), counter1..counter4, 0x00 }
 * Note: if value starts with 00 01 (service block header), offset is shifted by 2.
 */
export function decodeSimlock(value: Uint8Array): SimlockInfo {
  const offset = value.length >= 2 && value[0] === 0x00 && value[1] === 0x01 ? 2 : 0;
  const lockstype = value[offset + 3] ?? 0;
  const locksclosed = value[offset + 4] ?? 0;
  const bits = (v: number) => [0, 1, 2, 3].map((i) => Boolean(v & (1 << i)));
  const closedBits = bits(locksclosed);
  const closedCount = closedBits.filter(Boolean).length;
  const counters = Array.from(value.subarray(offset + 11, offset + 15));

  return {
    typesUser: bits(lockstype),
    closed: closedBits,
    counters: counters.length === 4 ? counters : [0, 0, 0, 0],
    allOpen: locksclosed === 0,
    closedCount,
    raw: Array.from(value)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" "),
  };
}

/** Product profile settings: 4 bytes of permanent-memory feature bits. */
export function decodePps(value: Uint8Array): { byte: number; bits: boolean[] }[] {
  return Array.from(value.subarray(0, 4)).map((b, i) => ({
    byte: i,
    bits: Array.from({ length: 8 }, (_, bit) => Boolean(b & (1 << bit))),
  }));
}
