// Simple pagination parser for list endpoints (matches PDF Sec 5 UI requirements)
export interface PaginationParams {
  page: number;
  limit: number;
  offset: number;
}

export function getPagination(query: Record<string, unknown>): PaginationParams {
  const rawPage = Number(query.page ?? 1);
  const rawLimit = Number(query.limit ?? 20);

  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(Math.floor(rawLimit), 100)
      : 20;

  return {
    page,
    limit,
    offset: (page - 1) * limit,
  };
}
