import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface UggCodeType {
  code: string;
  description: string;
}

interface ApiUggCodeTypeResponse {
  code: number;
  data: UggCodeType[];
  message: string;
  status: string;
  timestamp: string;
}

@Injectable({ providedIn: 'root' })
export class DatatexUggCodeTypes {
  private readonly http = inject(HttpClient);

  async list(): Promise<UggCodeType[]> {
    const res = await firstValueFrom(
      this.http.get<ApiUggCodeTypeResponse>(`${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/ugg-code-types`),
    );
    return res.data ?? [];
  }
}
