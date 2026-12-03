import { CLASSROOM_TOURS } from './classroom-tours';
import {
  ACCOUNT_TOURS,
  HOME_TOURS,
  MESSAGES_TOURS,
  NOTIFICATIONS_TOURS,
} from './screen-tours';
import type { TourDefinition, TourKind, TourRole } from './tour-types';

export const TOURS: Record<TourKind, Record<TourRole, TourDefinition>> = {
  home: HOME_TOURS,
  messages: MESSAGES_TOURS,
  notifications: NOTIFICATIONS_TOURS,
  account: ACCOUNT_TOURS,
  classroom: CLASSROOM_TOURS,
};

export function getTour(kind: TourKind, role: TourRole): TourDefinition {
  return TOURS[kind][role];
}
