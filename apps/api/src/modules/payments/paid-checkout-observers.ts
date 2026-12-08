import { Injectable, Logger } from '@nestjs/common';
import type {
  FamilyPaymentEvent,
  ProviderRefundUpdate,
} from './stripe/stripe-connect.gateway';

/**
 * Lets modules that depend on payments react to verified provider events
 * without payments depending on them (booking and billing import payments,
 * never the reverse). Observers register at startup. A failing observer is
 * logged and does not fail the webhook: the event is already recorded, and
 * each observer's own sweep retries it.
 */
abstract class ObserverRegistry<Observer, Payload> {
  private readonly logger = new Logger(this.constructor.name);
  private readonly observers: Observer[] = [];

  register(observer: Observer) {
    if (!this.observers.includes(observer)) this.observers.push(observer);
  }

  async notify(payload: Payload) {
    for (const observer of this.observers) {
      try {
        await this.deliver(observer, payload);
      } catch (error) {
        this.logger.warn(
          `${this.describe(payload)} deferred to the sweep: ${String(error)}`,
        );
      }
    }
  }

  protected abstract deliver(observer: Observer, payload: Payload): Promise<unknown>;
  protected abstract describe(payload: Payload): string;
}

/** Something that acts once a provider has verified a checkout payment. */
export interface PaidCheckoutObserver {
  onVerifiedCheckout(attemptId: string): Promise<unknown>;
}

@Injectable()
export class PaidCheckoutObservers extends ObserverRegistry<
  PaidCheckoutObserver,
  string
> {
  protected deliver(observer: PaidCheckoutObserver, attemptId: string) {
    return observer.onVerifiedCheckout(attemptId);
  }
  protected describe(attemptId: string) {
    return `Checkout ${attemptId} settlement`;
  }
}

/** Something that tracks a provider refund once its status changes. */
export interface RefundUpdateObserver {
  onRefundUpdate(update: ProviderRefundUpdate): Promise<unknown>;
}

@Injectable()
export class RefundUpdateObservers extends ObserverRegistry<
  RefundUpdateObserver,
  ProviderRefundUpdate
> {
  protected deliver(observer: RefundUpdateObserver, update: ProviderRefundUpdate) {
    return observer.onRefundUpdate(update);
  }
  protected describe(update: ProviderRefundUpdate) {
    return `Refund ${update.refundId} update`;
  }
}

/** Something that settles a family payment once its result is recorded. */
export interface FamilyPaymentObserver {
  onFamilyPayment(event: FamilyPaymentEvent): Promise<unknown>;
}

@Injectable()
export class FamilyPaymentObservers extends ObserverRegistry<
  FamilyPaymentObserver,
  FamilyPaymentEvent
> {
  protected deliver(observer: FamilyPaymentObserver, event: FamilyPaymentEvent) {
    return observer.onFamilyPayment(event);
  }
  protected describe(event: FamilyPaymentEvent) {
    return `Family payment ${event.paymentId} ${event.outcome}`;
  }
}
