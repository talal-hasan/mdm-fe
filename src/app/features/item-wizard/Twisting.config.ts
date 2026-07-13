import { FormSnapshot, YarnTypeConfig } from './wizard.types';

function describe(v: FormSnapshot): string {
  const parts: string[] = [];
  if (v['process']) parts.push(String(v['process']));
  if (v['tpiDraft']) parts.push(String(v['tpiDraft']));
  if (v['finish']) parts.push(String(v['finish']));
  return parts.join(' ').toUpperCase();
}

export const TWISTING_CONFIG: YarnTypeConfig = {
  id: 'TWISTED',
  label: 'Doubling/Twisting/Intermingling',
  steps: [
    { id: 'details', title: 'Details' },
    { id: 'components', title: 'Components', kind: 'components' },
  ],
  describe,
  componentTable: {
    columns: ['itemCode', 'description', 'ratio', 'isOuterYarn'],
    maxRows: Infinity,
    editable: true,
  },
  fields: [
    { key: 'process', label: 'Process', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'process', strategy: 'static' } },
    { key: 'uom', label: 'UOM', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'uom', strategy: 'static' } },

    { key: 'buyer', label: 'Buyer', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'buyer', strategy: 'static' } },
    { key: 'nature', label: 'Nature', control: 'select', step: 'details', width: 'half', lov: { key: 'nature', strategy: 'static' } },
    { key: 'shadeTag', label: 'Shade tag', control: 'select', step: 'details', width: 'half', lov: { key: 'shadeTag', strategy: 'static' } },
    { key: 'specialTreatment', label: 'Special treatment', control: 'select', step: 'details', width: 'half', lov: { key: 'specialTreatment', strategy: 'static' } },
    { key: 'strength', label: 'Strength', control: 'select', step: 'details', width: 'half', lov: { key: 'strength', strategy: 'static' } },
    { key: 'claim', label: 'Claim', control: 'select', step: 'details', width: 'half', lov: { key: 'claim', strategy: 'static' } },
    { key: 'tpiDraft', label: 'TPI/Draft', control: 'text', step: 'details', width: 'half', placeholder: 'e.g. 5-6' },

    { key: 'finish', label: 'Finish', control: 'radio', step: 'details', required: true, lov: { key: 'finish', strategy: 'static' } },
    { key: 'isTraceable', label: 'Is traceable', control: 'toggle', step: 'details', width: 'half' },

    { key: 'hsCode', label: 'HS Code', control: 'hscode', step: 'details' },
  ],
};