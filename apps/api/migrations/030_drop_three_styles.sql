-- Three looks are removed from the product (owner decision 2026-12-07: they looked rough for an organization's tool):
-- neobrutalism, terminal and claymorphism. People who chose one go back to their organization's default; an organization
-- that used one as its default moves to liquid-glass; they leave every allowed list (an emptied list means "every style").

UPDATE user_prefs SET style = NULL, updated_at = now()
 WHERE style IN ('neobrutalism', 'terminal', 'claymorphism');

UPDATE org_policies
   SET allowed_styles = (SELECT CASE WHEN count(*) = 0 THEN NULL ELSE array_agg(s ORDER BY ord) END
                           FROM unnest(allowed_styles) WITH ORDINALITY AS u(s, ord)
                          WHERE s NOT IN ('neobrutalism', 'terminal', 'claymorphism')),
       updated_at = now()
 WHERE allowed_styles && ARRAY['neobrutalism', 'terminal', 'claymorphism'];

-- The default must stay one of the allowed styles: liquid-glass when it is allowed, otherwise the first allowed one.
UPDATE org_policies
   SET default_style = CASE WHEN allowed_styles IS NULL OR 'liquid-glass' = ANY (allowed_styles) THEN 'liquid-glass' ELSE allowed_styles[1] END,
       updated_at = now()
 WHERE default_style IN ('neobrutalism', 'terminal', 'claymorphism');
