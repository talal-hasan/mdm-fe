export const YARN_GROUPS = ['Elastomeric Yarns', 'Filament Yarn', 'Speciality', 'Spun Yarns', 'Third Party Yarn'];

export type MdRecord = { id: string } & Record<string, unknown>;

export interface MdField {
  key: string;
  label: string;
  type: 'text' | 'ref' | 'tags';
  placeholder?: string;
  ref?: string; // entity key, for type 'ref'
  options?: string[]; // for type 'tags'
}

export interface MdColumn {
  key: string;
  label: string;
  kind: 'text' | 'ref' | 'tags';
  ref?: string;
}

export interface MdEntity {
  key: string;
  label: string;
  fields: MdField[];
  columns: MdColumn[];
  display: (r: MdRecord) => string; // how this record reads when referenced elsewhere
  unique: (r: MdRecord) => string; // uniqueness signature
}

// Add a new LOV later = one entry here. No new component.
export const MASTER_DATA: MdEntity[] = [
  {
    key: 'countType',
    label: 'Count type',
    fields: [{ key: 'value', label: 'Value', type: 'text', placeholder: 'e.g. NE' }],
    columns: [{ key: 'value', label: 'Value', kind: 'text' }],
    display: (r) => String(r['value'] ?? ''),
    unique: (r) => String(r['value'] ?? ''),
  },
  {
    key: 'count',
    label: 'Count',
    fields: [
      { key: 'countTypeId', label: 'Count type', type: 'ref', ref: 'countType' },
      { key: 'value', label: 'Value', type: 'text', placeholder: 'e.g. 20' },
    ],
    columns: [
      { key: 'value', label: 'Value', kind: 'text' },
      { key: 'countTypeId', label: 'Count type', kind: 'ref', ref: 'countType' },
    ],
    display: (r) => String(r['value'] ?? ''),
    unique: (r) => `${r['countTypeId']}::${r['value']}`,
  },
  {
    key: 'process',
    label: 'Process',
    fields: [
      { key: 'name', label: 'Name', type: 'text', placeholder: 'e.g. CDD' },
      { key: 'groups', label: 'Yarn groups', type: 'tags', options: YARN_GROUPS },
    ],
    columns: [
      { key: 'name', label: 'Name', kind: 'text' },
      { key: 'groups', label: 'Yarn groups', kind: 'tags' },
    ],
    display: (r) => String(r['name'] ?? ''),
    unique: (r) => String(r['name'] ?? ''),
  },
  {
    key: 'color',
    label: 'Color',
    fields: [{ key: 'name', label: 'Name', type: 'text', placeholder: 'e.g. Navy' }],
    columns: [{ key: 'name', label: 'Name', kind: 'text' }],
    display: (r) => String(r['name'] ?? ''),
    unique: (r) => String(r['name'] ?? ''),
  },
  {
    key: 'shade',
    label: 'Shade',
    fields: [
      { key: 'colorId', label: 'Color', type: 'ref', ref: 'color' },
      { key: 'name', label: 'Shade name', type: 'text', placeholder: 'e.g. Navy 4874' },
    ],
    columns: [
      { key: 'name', label: 'Shade name', kind: 'text' },
      { key: 'colorId', label: 'Color', kind: 'ref', ref: 'color' },
    ],
    display: (r) => String(r['name'] ?? ''),
    unique: (r) => `${r['colorId']}::${r['name']}`,
  },
];

export function entityByKey(key: string): MdEntity | undefined {
  return MASTER_DATA.find((e) => e.key === key);
}