import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { Session } from './session';

function isCredentialAttempt(url: string): boolean {
  return (
    url.includes('/auth/login') ||
    url.includes('/auth/verify-2fa') ||
    url.includes('/auth/setup-2fa') ||
    url.includes('/auth/sso/callback') ||
    url.includes('/auth/me')
  );
}

export const sessionInterceptor: HttpInterceptorFn = (req, next) => {
  const session = inject(Session);
  const router = inject(Router);
  return next(req.clone({ withCredentials: true })).pipe(
    catchError((err: unknown) => {
      if (
        err instanceof HttpErrorResponse &&
        err.status === 401 &&
        !isCredentialAttempt(req.url)
      ) {
        session.clear();
        const path = router.url;
        if (!path.startsWith('/login')) {
          void router.navigate(['/login'], { queryParams: { redirect: path } });
        }
      }
      return throwError(() => err);
    }),
  );
};
