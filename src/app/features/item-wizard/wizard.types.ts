export type ControlType =
  | 'select'
  | 'radio'
  | 'toggle'
  | 'text'
  | 'typeahead'
  | 'multiselect'
  | 'composition'
  | 'hscode';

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
}

export interface StepDef {
  id: string;
  title: string;
}

export interface YarnTypeConfig {
  id: string;
  label: string;
  steps: StepDef[];
  fields: FieldDef[];
  describe: (v: FormSnapshot) => string;
}

export type FormSnapshot = Record<string, unknown>;

export interface LovOption {
  value: string;
  label: string;
  meta?: Record<string, unknown>;
}

export interface CompositionRow {
  value: string;
  label: string;
  ratio: number;
}