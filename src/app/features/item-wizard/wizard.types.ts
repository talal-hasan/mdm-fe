export type ControlType =
  | 'select'
  | 'radio'
  | 'toggle'
  | 'text'
  | 'typeahead'
  | 'multiselect'
  | 'composition'
  | 'contentMaster'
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
  // (Apparel), or where the match is unreliable enough that always loading
  // the full list is the safer default (Dyed — see Dyed.config.ts's hsCode
  // field).
  browseOnly?: boolean;
  // hscode control only: the code+description are set once (by a copy-in
  // such as Dyed's source-yarn pick) and must never be changed afterward —
  // renders as plain read-only text, no select/Apply/Browse/Reset at all.
  lockedValue?: boolean;
  // Fills the field in when its LOV resolves to exactly one option. Used
  // where the backend already narrows the list to a single configured
  // value, so leaving the user to pick it adds nothing but a way to forget.
  autoSelectSingle?: boolean;
  // yarnSearch control only: which catalog to search. 'oracle' (default) is
  // the Hosiery base-yarn lookup; 'apparel' is the Datatex yarn list,
  // scoped to the active item type.
  // 'oracleAny' is the same Oracle lookup without Dyed's restriction to
  // dyeable finishes (Yarn's "Select existing yarn" may copy any yarn).
  searchSource?: 'oracle' | 'oracleAny' | 'apparel';
  // yarnSearch control with startNewOption: wording of the "existing"
  // choice, where "Copy an existing yarn" (Datatex) doesn't fit.
  existingModeLabel?: string;
  existingModeHint?: string;
  // yarnSearch control only: offers "Start new" alongside the search, so
  // the user makes an explicit choice between building from scratch and
  // copying a yarn. The choice is stored as `<key>Mode` ('new' |
  // 'existing') and either answer satisfies the step.
  startNewOption?: boolean;
  // yarnSearch control, apparel source only: restricts the picker to yarns
  // of these item types (DSY is made from an RSY or FIL yarn).
  searchItemTypes?: string[];
  // contentMaster control only: where "use existing content" reads from.
  // 'contentMaster' (default) is Oracle's /content-masters catalog;
  // 'bcp' is Datatex's Blend Composition % lookup, whose stored breakdown
  // plays the same role and is submitted as bcpOid.
  existingSource?: 'contentMaster' | 'bcp';
  // For select/typeahead fields backed by a lov: once that lov's options
  // load, if the field is still empty, auto-selects the option whose value
  // matches this. Unlike `derive`, this doesn't lock the field — the user
  // can still change it afterward.
  defaultValue?: string;
  // Client-side narrowing of a lov-backed field's options, applied after
  // they load (by label, case-insensitive) — for a form-type-specific
  // restriction the backend doesn't already apply (e.g. Covering's Process
  // limited to ACV/DCV/SCV, Twisting's to TWD/IMG/DUBL, Covering's Finish
  // excluding Melange). Only one of the two is normally set per field.
  allowValues?: string[];
  excludeValues?: string[];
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

/**
 * One row of the structured Content table (Certificate / Brand / Content /
 * Prefix / Postfix / Ratio). Both oid and label are kept per lookup: the
 * oid is what the API takes, the label is what the table and the live
 * description render without a second round-trip.
 */
export interface ContentComponentRow {
  certificateOid?: number;
  certificateLabel?: string;
  brandOid?: number;
  brandLabel?: string;
  prefix?: string;
  fiberOid?: number;
  fiberLabel?: string;
  postfix?: string;
  ratio: number;
  // Datatex only: the COMP lookup oid of this row, present when the row
  // came from an existing BCP's breakdown. Sent as compositions[].
  compositionOid?: number;
}

/** Human-readable form of one content row, in the order the components are
 *  written: certificate, brand, prefix, fiber, postfix. */
export function contentRowLabel(r: ContentComponentRow): string {
  return [r.certificateLabel, r.brandLabel, r.prefix, r.fiberLabel, r.postfix]
    .filter((p) => p != null && String(p).trim() !== '')
    .join(' ');
}

/**
 * Flattens the structured Content rows down to the plain fibre-name rows
 * the HS rule engine works in (its content1-5 / composition1-5 variables
 * are fibre names and ratios — certificate, brand, prefix and postfix have
 * no place in them). Rows that already carry a `label` pass through, so the
 * Apparel forms — still on CompositionRow — are unaffected.
 */
export function toCompositionRows(v: unknown): CompositionRow[] {
  const rows = (v as (CompositionRow | ContentComponentRow)[] | undefined) ?? [];
  return rows
    .map((r) =>
      'label' in r
        ? r
        : {
            value: r.fiberLabel ?? '',
            label: r.fiberLabel ?? '',
            ratio: r.ratio,
            code: r.fiberOid != null ? String(r.fiberOid) : undefined,
          },
    )
    .filter((r) => !!r.label);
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
