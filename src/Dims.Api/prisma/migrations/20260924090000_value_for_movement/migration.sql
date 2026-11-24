-- A challan line valued at the demo inventory list's own "Value for Movement".
--
-- DIMS keeps the demo inventory now and applies no rule of its own: the list's
-- value comes first, the book value only where the list says nothing. The old
-- SUPPLIED_NIL_VALUE stays for the lines drawn before this.

ALTER TYPE "ValuationSource" ADD VALUE 'VALUE_FOR_MOVEMENT' BEFORE 'NBV';
