import { effect, inject, untracked, type WritableSignal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, type ParamMap } from '@angular/router';

export interface QueryBinding {
  read: () => string;
  write: (raw: string | null) => void;
  fallback: string;
}

/** One signal kept in one query parameter. The parameter is left out while the signal holds its default. */
export function queryParam<T extends string | number>(signal: WritableSignal<T>, fallback: NoInfer<T>): QueryBinding {
  return {
    read: () => String(signal()),
    write: (raw) => {
      if (raw === null) signal.set(fallback);
      else if (typeof fallback === 'number') signal.set((Number(raw) || fallback) as T);
      else signal.set(raw as T);
    },
    fallback: String(fallback),
  };
}

/**
 * Keeps a page's view (search, tab, sort, page) in its URL, so Back and refresh return to it and links can set it.
 * Call from a constructor.
 */
export function queryState(bindings: Record<string, QueryBinding>): void {
  const route = inject(ActivatedRoute);
  const router = inject(Router);
  const entries = Object.entries(bindings);
  const fromUrl = (params: ParamMap) => JSON.stringify(entries.map(([name, b]) => params.get(name) ?? b.fallback));
  // What the signals and the URL last agreed on, so neither side echoes the other.
  let agreed = '';

  route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
    const next = fromUrl(params);
    if (next === agreed) return;
    agreed = next;
    for (const [name, binding] of entries) binding.write(params.get(name));
  });

  effect(() => {
    const values = entries.map(([, binding]) => binding.read());
    untracked(() => {
      const next = JSON.stringify(values);
      if (next === agreed) return;
      agreed = next;
      void router.navigate([], {
        relativeTo: route,
        queryParams: Object.fromEntries(entries.map(([name, b], i) => [name, values[i] === b.fallback ? null : values[i]])),
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    });
  });
}

/**
 * One-off requests in the URL (?new=1, ?edit=3): run them, then drop them. Also catches ones that arrive while the
 * page is already open, such as from the command palette. Call from a constructor, and start it once data is loaded.
 */
export function queryActions(names: string[], run: (params: ParamMap) => void): () => void {
  const route = inject(ActivatedRoute);
  const router = inject(Router);
  const params$ = route.queryParamMap.pipe(takeUntilDestroyed());
  return () => {
    params$.subscribe((params) => {
      if (!names.some((name) => params.has(name))) return;
      run(params);
      void router.navigate([], {
        relativeTo: route,
        queryParams: Object.fromEntries(names.map((name) => [name, null])),
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    });
  };
}
