import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';

@Component({
  selector: 'app-verify2fa',
  imports: [RouterLink, HlmButtonImports, HlmCardImports, HlmCheckboxImports, HlmFieldImports, HlmInputImports],
  templateUrl: './verify2fa.html',
})
export class Verify2fa {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  readonly code = signal('');
  readonly useBackup = signal(false);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly submitted = signal(false);

  async submit(event: Event): Promise<void> {
    event.preventDefault();
    this.submitted.set(true);
    this.error.set('');
    const value = this.code().trim();
    if (!value) return;
    this.busy.set(true);
    try {
      await this.api.verify2fa(value, this.useBackup());
      await this.session.fetchMe();
      await this.router.navigateByUrl('/');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
