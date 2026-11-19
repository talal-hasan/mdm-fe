import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface FormTypeOption {
  id: string;    // API `code` — also the internal YarnTypeConfig id and the
                  // `formType` sent to the preview/submission APIs
  label: string; // API `title`, except RAW_WHITE is overridden to "Yarn"
}

interface ApiFormTypeItem {
  code: string;
  title: string;
}

interface ApiFormTypeResponse {
  code: number;
  data: ApiFormTypeItem[];
  status: string;
}

// The Yarn wizard covers Rawwhite/Marl/Melange, but its formType code is
// RAW_WHITE and the API's own title ("RW/MM/ML") isn't what we want shown —
// this is the one deliberate label override the user asked for.
const TITLE_OVERRIDES: Record<string, string> = {
  RAW_WHITE: 'Yarn',
};

@Injectable({ providedIn: 'root' })
export class FormTypes {
  private readonly http = inject(HttpClient);

  async list(): Promise<FormTypeOption[]> {
    const res = await firstValueFrom(
      this.http.get<ApiFormTypeResponse>(`${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items/form-types`),
    );
    return (res.data ?? []).map((i) => ({
      id: i.code,
      label: TITLE_OVERRIDES[i.code] ?? i.title,
    }));
  }
}