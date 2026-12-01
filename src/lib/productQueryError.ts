/** Safe public copy; raw DB errors/rows are never rendered as product absence. */
export type ProductQueryFailure = 'offline' | 'network' | 'timeout' | 'authentication' | 'permission' | 'server' | 'configuration';

const copy: Record<ProductQueryFailure, string> = {
  offline: '인터넷 연결이 끊겨 제품 정보를 불러오지 못했습니다. 연결 후 다시 불러와 주세요.',
  network: '제품 정보를 불러오지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.',
  timeout: '제품 정보를 불러오지 못했습니다. 응답 대기 시간이 지나 조회를 종료했습니다. 다시 시도해 주세요.',
  authentication: '제품 정보를 불러오지 못했습니다. 인증 상태를 확인한 뒤 다시 시도해 주세요.',
  permission: '제품 정보를 불러오지 못했습니다. 현재 이 정보를 조회할 권한을 확인할 수 없습니다.',
  server: '제품 정보를 불러오지 못했습니다. 서비스 응답에 문제가 있어 잠시 후 다시 시도해 주세요.',
  configuration: '제품 정보를 불러오지 못했습니다. 서비스 연결 설정을 확인 중입니다.',
};

export class ProductQueryError extends Error {
  readonly reference: string;
  readonly kind: ProductQueryFailure;
  constructor(kind: ProductQueryFailure = 'server') {
    super(copy[kind]);
    this.name = 'ProductQueryError';
    this.kind = kind;
    this.reference = `PRODUCT_${kind.toUpperCase()}`;
  }
}

export function classifyProductQueryError(error: unknown): ProductQueryError {
  if (error instanceof ProductQueryError) return error;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return new ProductQueryError('offline');
  const row = error as { code?: string; name?: string; message?: string; status?: number } | null;
  if (row?.code === '57014' || row?.name === 'TimeoutError' || row?.name === 'AbortError') return new ProductQueryError('timeout');
  if (row?.status === 401 || ['PGRST301', 'PGRST302', 'PGRST303'].includes(row?.code ?? '')) return new ProductQueryError('authentication');
  if (row?.status === 403 || row?.code === '42501') return new ProductQueryError('permission');
  if (row?.code === '42703' || row?.code === 'PGRST204') return new ProductQueryError('configuration');
  if (error instanceof TypeError || /fetch|network/i.test(row?.message ?? '')) return new ProductQueryError('network');
  return new ProductQueryError('server');
}

/** One bounded attempt. No automatic retry and no cached score promotion. */
export async function productQueryWithDeadline<T>(request: (signal: AbortSignal) => PromiseLike<T>, ms = 12000): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => request(controller.signal)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new ProductQueryError('timeout')); }, ms);
      }),
    ]);
  } catch (error) { throw classifyProductQueryError(error); }
  finally { clearTimeout(timer); }
}
