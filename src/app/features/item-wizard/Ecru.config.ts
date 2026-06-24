import { CompositionRow, FormSnapshot, YarnTypeConfig } from './wizard.types';

function describe(v: FormSnapshot): string {
  const parts: string[] = [];
  if (v['count']) parts.push(`${v['count']}/1`);
  if (v['countType']) parts.push(String(v['countType']));
  if (v['process']) parts.push(String(v['process']));
  if (v['finish']) parts.push(String(v['finish']));
  if (v['color']) parts.push(String(v['color']));
  for (const r of (v['content'] as CompositionRow[]) ?? []) {
    parts.push(`${r.ratio}% ${r.label}`);
  }
  for (const r of (v['rawMaterials'] as CompositionRow[]) ?? []) {
    parts.push(`${r.ratio}% ${r.label}`);
  }
  return parts.join(' ').toUpperCase();
}

// To add a step: add an entry to `steps` and tag fields with that step id.
// To add a field: push a FieldDef with the right `step`. No component changes needed.
export const ECRU_CONFIG: YarnTypeConfig = {
  id: 'ECRU',
  label: 'Yarn',
  steps: [
    { id: 'classification', title: 'Classification' },
     { id: 'content', title: 'Content' },
     { id: 'hscode', title: 'HS Code' },
    { id: 'attributes', title: 'Attributes' },
  ],
  describe,
  fields: [
    { key: 'group', label: 'Group', control: 'radio', step: 'classification', required: true, lov: { key: 'group', strategy: 'static' } },
    { key: 'finish', label: 'Finish', control: 'radio', step: 'classification', required: true, lov: { key: 'finish', strategy: 'static' } },
    { key: 'source', label: 'Source', control: 'radio', step: 'classification', required: true, lov: { key: 'source', strategy: 'static' } },

    { key: 'content', label: 'Content', control: 'composition', step: 'content', required: true, allowCreate: true, lov: { key: 'content', strategy: 'searchable' } },

    { key: 'hsCode', label: 'HS Code', control: 'hscode', step: 'hscode' },

    { key: 'count', label: 'Count', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'count', strategy: 'static' } },
    { key: 'countType', label: 'Count type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'countType', strategy: 'static' } },
    { key: 'process', label: 'Process', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'process', strategy: 'static' } },
    
    {
      key: 'color',
      label: 'Color',
      control: 'select',
      step: 'attributes',
      width: 'half',
      lov: { key: 'color', strategy: 'static' },
      derive: (v) => (v['finish'] === 'RAWWHITE' ? { value: 'WHITE', lock: true } : null),
    },
    { key: 'shade', label: 'Shade', control: 'typeahead', step: 'attributes', placeholder: 'Search shade…', lov: { key: 'shade', strategy: 'searchable', dependsOn: ['finish'] } },
    { key: 'uom', label: 'UOM', control: 'select', step: 'attributes', width: 'half', lov: { key: 'uom', strategy: 'static' } },
    { key: 'shadeTag', label: 'Shade tag', control: 'select', step: 'attributes', width: 'half', lov: { key: 'shadeTag', strategy: 'static' } },
    { key: 'specialTreatment', label: 'Special treatment', control: 'select', step: 'attributes', width: 'half', lov: { key: 'specialTreatment', strategy: 'static' } },
    { key: 'strength', label: 'Strength', control: 'select', step: 'attributes', width: 'half', lov: { key: 'strength', strategy: 'static' } },
    { key: 'buyer', label: 'Buyer', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'buyer', strategy: 'static' } },
    { key: 'claim', label: 'Claim', control: 'select', step: 'attributes', width: 'half', lov: { key: 'claim', strategy: 'static' } },
    { key: 'nature', label: 'Nature', control: 'select', step: 'attributes', width: 'half', lov: { key: 'nature', strategy: 'static' } },
    { key: 'isTraceable', label: 'Is traceable', control: 'toggle', step: 'attributes', width: 'half' },
    { key: 'isSpecialItem', label: 'Is special item', control: 'toggle', step: 'attributes', width: 'half' },
  ],
};

export interface TypeOption {
  id: string;
  label: string;
  hint: string;
}

export const TYPE_REGISTRY: TypeOption[] = [
  { id: 'ECRU', label: 'Yarn', hint: 'Rawwhite, marl, melange, dyed' },
  { id: 'DYED', label: 'Dyed', hint: 'Dyed yarn' },
  { id: 'TWISTING', label: 'Twisting', hint: 'Doubling / twisting / intermingling' },
  { id: 'COVERING', label: 'Covering', hint: 'Covered yarn' },
];

export interface SegmentOption {
  id: string;
  label: string;
  hint: string;
  organization: string;
}

export const SEGMENTS: SegmentOption[] = [
  { id: 'APPAREL', label: 'Apparel', hint: 'Active wear', organization: 'Interloop Active Wear Inventory Org' },
  { id: 'HOSIERY', label: 'Hosiery', hint: 'Hosiery', organization: 'Interloop Hosiery Inventory Org' },
];

// Dyed/Twisting/Covering reuse ECRU fields for now; swap in their own configs later.
export function getConfig(typeId: string): YarnTypeConfig {
  const type = TYPE_REGISTRY.find((t) => t.id === typeId) ?? TYPE_REGISTRY[0];
  return { ...ECRU_CONFIG, id: type.id, label: type.label };
}