import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface RecipeSeriesResult {
  recipeSeries: string;
  contentRecipeSeries: number;
  oidContentRecipeType: number;
  recipeSeriesTempOid: number;
}

interface ApiRecipeSeriesResponse {
  code: number;
  data: RecipeSeriesResult;
  status: string;
}

@Injectable({ providedIn: 'root' })
export class RecipeCode {
  private readonly http = inject(HttpClient);

  /**
   * Reserves the next recipe series number for a content recipe type.
   * oidContentRecipeType is the `code` (oid) captured automatically when the
   * user picks a recipeType option — see WizardStore.setValue's companion
   * <key>Code storage.
   */
  async generate(oidContentRecipeType: string): Promise<RecipeSeriesResult> {
    const res = await firstValueFrom(
      this.http.post<ApiRecipeSeriesResponse>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/recipe-series/generate`,
        { oidContentRecipeType: Number(oidContentRecipeType) },
      ),
    );
    return res.data;
  }
}