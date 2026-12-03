import { DYED_CONFIG } from './Dyed.config';
import { TWISTING_CONFIG } from './Twisting.config';
import { COVERING_CONFIG } from './Covering.config';
import { CompositionRow, ContentComponentRow, FormSnapshot, YarnTypeConfig, contentRowLabel } from './wizard.types';

// WHITE color OID — used by derive to lock colorCode when finish=RAWWHITE
const WHITE_COLOR_CODE = '11';

// The finish LOV returns either the short code ('RW') or the API's own
// yarn-finish enum member ('RAWWHITE') depending on which response shape
// /core/yarn-finishes serves — see fetchFinish in lov.ts. Both mean raw
// white, and both must lock Color to WHITE.
const isRawWhite = (v: unknown): boolean => v === 'RW' || v === 'RAWWHITE';

function describe(v: FormSnapshot): string {
  const parts: string[] = [];
  if (v['count']) parts.push(`${v['count']}/1`);
  if (v['countType']) parts.push(String(v['countType']));
  if (v['process']) parts.push(String(v['process']));
  if (v['finish']) parts.push(String(v['finish']));
  if (v['color']) parts.push(String(v['color']));
  for (const r of (v['content'] as ContentComponentRow[]) ?? []) {
    parts.push(`${r.ratio}% ${contentRowLabel(r)}`);
  }
  for (const r of (v['rawMaterials'] as CompositionRow[]) ?? []) {
    parts.push(`${r.ratio}% ${r.label}`);
  }
  return parts.join(' ').toUpperCase();
}

export const ECRU_CONFIG: YarnTypeConfig = {
  id: 'RAW_WHITE',
  label: 'Yarn',
  // HS Code is no longer a step of its own -- per Planning's UAT feedback it
  // sits inside Attributes, directly after Process.
  steps: [
    { id: 'source', title: 'Select Yarn' },
    { id: 'classification', title: 'Classification' },
    { id: 'content', title: 'Content' },
    { id: 'attributes', title: 'Attributes' },
  ],
  describe,
  fields: [
    // Optional: start from scratch, or pick an existing yarn and have
    // Classification, Content and Attributes filled from it (the user then
    // changes whatever differs). See ItemWizard.copyYarn().
    {
      key: 'sourceYarn',
      label: 'Select existing yarn',
      control: 'yarnSearch',
      step: 'source',
      searchSource: 'oracleAny',
      startNewOption: true,
      existingModeLabel: 'Select existing yarn',
      existingModeHint: 'Fill the form from a yarn, then change what differs',
      placeholder: 'Search by description or item code…',
    },
    { key: 'group', label: 'Group', control: 'radio', step: 'classification', required: true, lov: { key: 'group', strategy: 'static' } },
    { key: 'finish', label: 'Finish', control: 'radio', step: 'classification', required: true, lov: { key: 'finish', strategy: 'static' } },
    { key: 'source', label: 'Source', control: 'radio', step: 'classification', required: true, lov: { key: 'source', strategy: 'static' } },

    // Structured content: either a new Certificate/Brand/Content/Prefix/
    // Postfix/Ratio breakdown, or an existing content master reused by oid.
    // `lov` still points at /core/fibers — that is the Content column's
    // option list inside the table.
    { key: 'content', label: 'Content', control: 'contentMaster', step: 'content', required: true, allowCreate: true, lov: { key: 'content', strategy: 'searchable' } },

    { key: 'count', label: 'Count', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'count', strategy: 'static', dependsOn: ['groupCode'] } },
    { key: 'countType', label: 'Count type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'countType', strategy: 'static', dependsOn: ['groupCode'] } },
    { key: 'process', label: 'Process', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'process', strategy: 'static', dependsOn: ['groupCode'] } },

    // Directly after Process, as Planning asked. Fields render in the order
    // they are declared, so position here is the position on screen.
    { key: 'hsCode', label: 'HS Code', control: 'hscode', step: 'attributes' },

    {
      key: 'color',
      label: 'Color',
      control: 'select',
      step: 'attributes',
      width: 'half',
      required: true,
      lov: { key: 'color', strategy: 'static' },
      // When RW (Rawwhite): lock color label to WHITE
      derive: (v) => (isRawWhite(v['finish']) ? { value: 'WHITE', lock: true } : null),
    },
    {
      // Hidden field — stores color OID for shade API param; never rendered
      key: 'colorCode',
      label: 'Color code',
      control: 'text',
      step: 'attributes',
      visibleWhen: () => false,
      // When RW (Rawwhite): lock colorCode to WHITE's OID
      derive: (v) => (isRawWhite(v['finish']) ? { value: WHITE_COLOR_CODE, lock: true } : null),
    },

    {
      key: 'shade',
      label: 'Shade',
      control: 'typeahead',
      step: 'attributes',
      required: true,
      placeholder: 'Type 2+ chars to search shade…',
      // depends on colorCode so shade clears when color changes
      // colorCode is passed as oidColor in lovParams
      lov: { key: 'shade', strategy: 'searchable', dependsOn: ['colorCode'] },
    },

    { key: 'uom', label: 'UOM', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'uom', strategy: 'static' } },
    { key: 'shadeTag', label: 'Shade tag', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'shadeTag', strategy: 'static' } },
    { key: 'specialTreatment', label: 'Special treatment', control: 'select', step: 'attributes', width: 'half', lov: { key: 'specialTreatment', strategy: 'static' } },
    { key: 'strength', label: 'Strength', control: 'select', step: 'attributes', width: 'half', lov: { key: 'strength', strategy: 'static' } },
    { key: 'buyer', label: 'Buyer', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'buyer', strategy: 'static' } },
    { key: 'claim', label: 'Claim', control: 'select', step: 'attributes', width: 'half', lov: { key: 'claim', strategy: 'static' } },
    { key: 'nature', label: 'Nature', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'nature', strategy: 'static' } },
    { key: 'isTraceable', label: 'Is traceable', control: 'toggle', step: 'attributes', width: 'half' },
    { key: 'isSpecialItem', label: 'Is special item', control: 'toggle', step: 'attributes', width: 'half' },
  ],
};

export interface SegmentOption {
  id: string;
  label: string;
  hint: string;
  // Drives the /organizations/by-erp-source lookup — Apparel uses the
  // Datatex system, Hosiery uses Oracle. Actual organization list is fetched
  // live and user-selected on the Organizations step, not hardcoded here.
  erpSource: string;
}

export const SEGMENTS: SegmentOption[] = [
  { id: 'APPAREL', label: 'Apparel', hint: 'Active wear', erpSource: 'datatex-apparel' },
  { id: 'HOSIERY', label: 'Hosiery', hint: 'Hosiery', erpSource: 'oracle' },
];

// Keys match the real formType codes from /inventory-items/form-type
const CONFIG_REGISTRY: Record<string, YarnTypeConfig> = {
  RAW_WHITE: ECRU_CONFIG,
  DYED_YARN: DYED_CONFIG,
  TWISTED: TWISTING_CONFIG,
  COVERED: COVERING_CONFIG,
};

export function getConfig(typeId: string): YarnTypeConfig {
  return CONFIG_REGISTRY[typeId] ?? ECRU_CONFIG;
}
