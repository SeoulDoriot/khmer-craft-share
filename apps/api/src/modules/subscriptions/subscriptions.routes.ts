import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { env } from '../../config/env';
import { AppError } from '../../errors/app-error';
import { validate } from '../../middleware/validate';
import {
  createPlanCheckout,
  payments,
  planPaymentStatus,
  simulatePayment,
  subscription,
  upgrade,
} from './subscriptions.controller';
import { createPlanCheckoutSchema, upgradePlanSchema } from './subscriptions.validation';

const router = Router();

// Every route here is the signed-in seller acting on their own store;
// ownership is checked in the service, not by a role, because a SELLER must
// still not touch another seller's billing.
router.use(authenticate);

router.post('/checkout', validate(createPlanCheckoutSchema), createPlanCheckout);
router.post('/upgrade', validate(upgradePlanSchema), upgrade);

// Literal paths must precede the ':storeId' route, or they are read as ids.
router.get('/payments/:paymentId/status', planPaymentStatus);

/**
 * Marks a plan payment settled without involving ABA — a development aid for
 * working on the post-payment flow while PayWay is unreachable.
 *
 * It must never exist in production. Authentication is not protection here:
 * the caller is supposed to own the payment, so any seller could open a $12
 * Growth checkout, call this, and be upgraded for free. It is a paid plan
 * granted on the client's say-so, which is exactly what createStore and
 * resolvePayment both refuse to do everywhere else.
 */
router.post('/payments/:paymentId/simulate', (request, _response, next) => {
  if (env.isProduction) {
    return next(new AppError(404, 'Not found', 'NOT_FOUND'));
  }
  return simulatePayment(request, _response).catch(next);
});


router.get('/:storeId', subscription);
router.get('/:storeId/payments', payments);

export default router;
