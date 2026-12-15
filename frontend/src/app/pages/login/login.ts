import { Component, inject, signal } from '@angular/core';
import { FormField, FormRoot, email, form, required, submit } from '@angular/forms/signals';
import { ActivatedRoute, Router } from '@angular/router';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEye, lucideEyeOff } from '@ng-icons/lucide';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';
import { AuthLayout } from '../../shared/auth-layout';

@Component({
  selector: 'app-login',
  imports: [AuthLayout, FormField, FormRoot, HlmButtonImports, HlmFieldImports, HlmInputImports, HlmInputGroupImports, NgIcon],
  providers: [provideIcons({ lucideEye, lucideEyeOff })],
  templateUrl: './login.html',
})
export class Login {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly model = signal({ email: '', password: '' });
  readonly loginForm = form(this.model, (path) => {
    required(path.email, { message: 'Email is required.' });
    email(path.email, { message: 'Enter a valid email address.' });
    required(path.password, { message: 'Password is required.' });
  });

  readonly error = signal('');
  readonly showPassword = signal(false);
  readonly busy = signal(false);
  readonly ssoEnabled = signal(false);
  readonly ssoLoading = signal(false);

  constructor() {
    void this.prepare();
  }

  async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set('');
    await submit(this.loginForm, async () => {
      this.busy.set(true);
      try {
        const result = await this.session.login(this.model().email.trim(), this.model().password);
        if (result.requires_setup) {
          await this.router.navigate(['/setup-2fa']);
          return;
        }
        if (result.requires_2fa) {
          await this.router.navigate(['/verify-2fa']);
          return;
        }
        await this.session.fetchMe();
        const redirect = this.route.snapshot.queryParamMap.get('redirect') || '/';
        await this.router.navigateByUrl(redirect);
      } catch (err) {
        this.error.set(errorMessage(err));
      } finally {
        this.busy.set(false);
      }
    });
  }

  async startSso(): Promise<void> {
    this.error.set('');
    this.ssoLoading.set(true);
    try {
      const { url } = await this.api.startSsoLogin();
      window.location.assign(url);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.ssoLoading.set(false);
    }
  }

  private async prepare(): Promise<void> {
    try {
      await this.session.ensure();
      if (this.session.loggedIn()) {
        await this.router.navigateByUrl(this.route.snapshot.queryParamMap.get('redirect') || '/');
        return;
      }
    } catch {
      this.session.clear();
    }
    try {
      const caps = await this.api.capabilities();
      this.ssoEnabled.set(caps.sso_enabled);
    } catch {
      this.ssoEnabled.set(false);
    }
  }
}
