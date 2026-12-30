import { BaseRouteReuseStrategy, type ActivatedRouteSnapshot } from '@angular/router';

/** Moving from one record to another (/subnets/1 to /subnets/2) builds a fresh page, so it loads the new one. */
export class RecordRouteReuse extends BaseRouteReuseStrategy {
  override shouldReuseRoute(future: ActivatedRouteSnapshot, current: ActivatedRouteSnapshot): boolean {
    return super.shouldReuseRoute(future, current) && future.params['id'] === current.params['id'];
  }
}
