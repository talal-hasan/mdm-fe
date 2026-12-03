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
  // Details first, then Components (business request). Components used to
  // come first because HS Code's Apply at the end of Details needed them;
  // this form no longer has an HS Code (see the end of fields), so nothing
  // on Details depends on the components any more.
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
    { key: 'process', label: 'Process', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'process', strategy: 'static' }, allowValues: ['TWD', 'IMG', 'DUBL'] },
    { key: 'uom', label: 'UOM', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'uom', strategy: 'static' } },

    { key: 'buyer', label: 'Buyer', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'buyer', strategy: 'static' } },
    { key: 'nature', label: 'Nature', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'nature', strategy: 'static' } },
    { key: 'shadeTag', label: 'Shade tag', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'shadeTag', strategy: 'static' } },
    { key: 'specialTreatment', label: 'Special treatment', control: 'select', step: 'details', width: 'half', lov: { key: 'specialTreatment', strategy: 'static' } },
    { key: 'strength', label: 'Strength', control: 'select', step: 'details', width: 'half', lov: { key: 'strength', strategy: 'static' } },
    { key: 'claim', label: 'Claim', control: 'select', step: 'details', width: 'half', lov: { key: 'claim', strategy: 'static' } },
    { key: 'tpiDraft', label: 'TPI/Draft', control: 'text', step: 'details', width: 'half', placeholder: 'e.g. 5-6' },

    { key: 'finish', label: 'Finish', control: 'radio', step: 'details', required: true, lov: { key: 'finish', strategy: 'static' } },
    { key: 'isTraceable', label: 'Is traceable', control: 'toggle', step: 'details', width: 'half' },

    // Source is always Local on this form. The business asked for it to be
    // set rather than chosen ("auto-update Source as LC"), so it is derived
    // and locked rather than offered. Hidden because there is no decision
    // to present -- it still reaches both the preview and the create call
    // through effective(), which is what puts LC in the generated
    // description and the ERP payload.
    //
    // 'Local' is the InventoryItemOpenRequest.yarnSource enum member; LC is
    // the business's name for the same thing.
    {
      key: 'source',
      label: 'Source',
      control: 'text',
      step: 'details',
      visibleWhen: () => false,
      derive: () => ({ value: 'Local', lock: true }),
    },

    // No HS Code on this form -- per business request, removed entirely
    // for Doubling/Twisting/Intermingling (unlike Covering's earlier
    // "reposition, don't remove" UAT point, this is a later, explicit ask
    // to drop it, not relocate it).
  ],
};