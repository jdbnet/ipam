import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { AuthLayout } from '../../shared/auth-layout';

@Component({
  selector: 'app-sso-callback',
  imports: [AuthLayout, HlmButtonImports, RouterLink, HlmSpinnerImports],
  templateUrl: './sso-callback.html',
})
export class SsoCallback {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly error = signal('');

  constructor() {
    void this.finish();
  }

  private async finish(): Promise<void> {
    const code = this.route.snapshot.queryParamMap.get('code') ?? '';
    const state = this.route.snapshot.queryParamMap.get('state') ?? '';
    if (!code || !state) {
      this.error.set('The sign-in response is missing a code or state.');
      return;
    }
    try {
      const result = await this.api.ssoCallback(code, state);
      if (result.requires_setup) {
        await this.router.navigate(['/setup-2fa']);
        return;
      }
      if (result.requires_2fa) {
        await this.router.navigate(['/verify-2fa']);
        return;
      }
      await this.session.fetchMe();
      await this.router.navigateByUrl('/');
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
