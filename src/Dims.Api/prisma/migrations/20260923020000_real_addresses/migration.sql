-- Jorja Dornan, Feargal Butala and Beauden Vasquez, under their real addresses.
--
-- The seed invented dotted addresses for its cast -- jorja.dornan@,
-- feargal.butala@, beauden.vasquez@ -- and the business's approval matrix names the
-- same three people the way Acme writes them: jorja_dornan@, feargal_butala@,
-- beauden_vasquez@. Two accounts for one person is two inboxes, two sets of roles
-- and a history split down the middle, so the accounts are renamed rather
-- than twinned: the same rows, the same ids, the same audit trail.
--
-- Guarded, so it is safe wherever it runs: an address is only taken if nobody
-- holds it already. The seed applies the same map before it upserts, so a seed
-- run first cannot mint the underscored twin that would then block this.

UPDATE "AppUser" AS u
   SET "email" = r.real, "updatedAt" = now()
  FROM (VALUES
         ('jorja.dornan@example.com',  'jorja_dornan@example.com'),
         ('feargal.butala@example.com', 'feargal_butala@example.com'),
         ('beauden.vasquez@example.com',   'beauden_vasquez@example.com')
       ) AS r(dotted, real)
 WHERE u."email" = r.dotted
   AND NOT EXISTS (SELECT 1 FROM "AppUser" AS t WHERE t."email" = r.real);

-- A location's contact is typed on Master data, and could be one of them.
UPDATE "Location" AS l
   SET "contactEmail" = r.real
  FROM (VALUES
         ('jorja.dornan@example.com',  'jorja_dornan@example.com'),
         ('feargal.butala@example.com', 'feargal_butala@example.com'),
         ('beauden.vasquez@example.com',   'beauden_vasquez@example.com')
       ) AS r(dotted, real)
 WHERE l."contactEmail" = r.dotted;

UPDATE "Location" AS l
   SET "returnsContactEmail" = r.real
  FROM (VALUES
         ('jorja.dornan@example.com',  'jorja_dornan@example.com'),
         ('feargal.butala@example.com', 'feargal_butala@example.com'),
         ('beauden.vasquez@example.com',   'beauden_vasquez@example.com')
       ) AS r(dotted, real)
 WHERE l."returnsContactEmail" = r.dotted;
