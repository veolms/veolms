/**
 * Public surface of the gamification module.
 *
 * Routes and the background worker use the composed service; repositories
 * and engines stay private to the module.
 */
export {
  createGamificationService,
  type GamificationActor,
  type GamificationService,
} from "./gamification.service.ts";
export {
  GamificationWorker,
  type GamificationWorkerOptions,
} from "./gamification.worker.ts";
