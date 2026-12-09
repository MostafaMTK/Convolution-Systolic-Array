// The logic views of the design on screen.
import { D } from '../designs/active'
import { logicOf } from './bind'

/** Does this block of the design on screen have a logic view? */
export const hasLogic = (block: string) => !!logicOf(D.LOGIC, block)
