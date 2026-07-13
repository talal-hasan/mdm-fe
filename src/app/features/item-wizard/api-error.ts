export interface ApiErrorDetail {
  errorCode: string;
  detail: string;
  fieldErrors?: Record<string, string>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly detail: ApiErrorDetail | null,
  ) {
    super(message);
  }
}