export type ControlType =
  | 'select'
  | 'radio'
  | 'toggle'
  | 'text'
  | 'typeahead'
  | 'multiselect'
  | 'composition'
  | 'hscode'
  | 'recipecode'
  | 'yarnSearch';

export interface LovSource {
  key: string;
  strategy: 'static' | 'searchable';
  dependsOn?: string[];
}

export interface DeriveResult {
  value: unknown;
  lock: boolean;
}

export interface FieldDef {
  key: string;
  label: string;
  control: ControlType;
  step: string;
  width?: 'full' | 'half';
  required?: boolean;
  placeholder?: string;
  lov?: LovSource;
  visibleWhen?: (v: FormSnapshot) => boolean;
  derive?: (v: FormSnapshot) => DeriveResult | null;
  allowCreate?: boolean;
  // hscode control only: hides the Apply/Enter-manually paths, leaving only
  // Browse all codes. Set where there's no rule engine wired up to auto-match
  // (currently Apparel).
  browseOnly?: boolean;
  // For select/typeahead fields backed by a lov: once that lov's options
  // load, if the field is still empty, auto-selects the option whose value
  // matches this. Unlike `derive`, this doesn't lock the field — the user
  // can still change it afterward.
  defaultValue?: string;
}

export interface StepDef {
  id: string;
  title: string;
  kind?: 'fields' | 'components'; // defaults to 'fields' when omitted
}

export interface ComponentTableConfig {
  columns: ('description' | 'itemCode' | 'ratio' | 'isOuterYarn')[];
  maxRows: number; // 1 for Dyed (single, replace-on-add), Infinity for Twisting/Covering
  editable: boolean; // false for Dyed (row is locked once added), true for Twisting/Covering
  innerYarnKey?: string; // Covering only — field key whose value auto-seeds the first component row
}

export interface YarnTypeConfig {
  id: string;
  label: string;
  steps: StepDef[];
  fields: FieldDef[];
  describe: (v: FormSnapshot) => string;
  componentTable?: ComponentTableConfig;
}

export type FormSnapshot = Record<string, unknown>;

export interface LovOption {
  value: string;
  label: string;
  code?: string;        // OID from backend — used for dependent LOV params
  meta?: Record<string, unknown>;
}

export interface CompositionRow {
  value: string;
  label: string;
  ratio: number;
  code?: string; // fiber oid — needed for preview API's fibers[].fiberOid
}

export interface ComponentRow {
  itemCode?: string;
  oid?: number; // inventory item oid — needed for preview API's components[].inventoryItemOid
  description: string;
  ratio?: number;
  isOuterYarn?: boolean;
  locked?: boolean; // true for Dyed's single non-editable row
}

export type SourceMode = 'new' | 'existing' | 'copy';

// Apparel attribute groups (the "UGG" column from the yarn/apparel field
// mapping sheet) served by /datatex/yarn/lookups/search, itemTypeCode-scoped.
// Shared between lov.ts (routing the fetch) and wizard-store.ts (attaching
// itemTypeCode as a param) so neither has to import the other's concerns.
export const APPAREL_ATTRIBUTE_UGG_KEYS = new Set([
  'YCS', 'YCT', 'BLC', 'BCP', 'SPM', 'SPP', 'SPS', 'SCL',
  'YCF', 'LUS', 'SPF', 'FCL', 'YRC', 'HCL', 'SPE', 'ECL', 'COMP',
  'YARNSYS', 'PLANT',
]);
