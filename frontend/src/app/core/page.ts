import { Service, signal } from '@angular/core';

/** What the shell header shows after the section name: detail pages set it to the record's name. */
@Service()
export class PageTitle {
  readonly detail = signal('');
}
