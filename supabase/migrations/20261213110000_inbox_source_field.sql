-- Owner, 2026-12-13: "cədvələ bir dənə sütun əlavə elə. LinkedIn saved, Instagram saved, Facebook saved … junk
-- yaranmasın, hər şey öz yerində." Every capture says where it came from in the custom field "Source"
-- (props.source, set by _shared/capture.ts), and the Inbox table shows it as its first column.
-- Kind also gets the save kinds the AI uses since today (#208): Job, Event, Call / grant, Research.
CREATE OR REPLACE FUNCTION public.add_default_fields(ws uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.fields (workspace_id, key, name, kind, options, item_types, position) VALUES
    (ws, 'kind', 'Kind', 'select',
     '[{"id":"idea","name":"Idea","color":"yellow"},{"id":"question","name":"Question","color":"blue"},{"id":"todo","name":"To-do","color":"green"},{"id":"resource","name":"Resource","color":"purple"},{"id":"job","name":"Job","color":"orange"},{"id":"event","name":"Event","color":"pink"},{"id":"grant","name":"Call / grant","color":"red"},{"id":"research","name":"Research","color":"gray"}]',
     ARRAY['capture'], 0),
    (ws, 'who', 'Who', 'select',
     '[{"id":"me","name":"Me","color":"blue"},{"id":"with_ai","name":"With AI","color":"purple"},{"id":"ai","name":"AI","color":"green"}]',
     ARRAY['task', 'project', 'routine'], 1),
    (ws, 'source', 'Source', 'select',
     '[{"id":"linkedin","name":"LinkedIn saved","color":"blue"},{"id":"linkedin_job","name":"LinkedIn job","color":"blue"},{"id":"linkedin_message","name":"LinkedIn message","color":"blue"},{"id":"instagram","name":"Instagram saved","color":"pink"},{"id":"facebook","name":"Facebook saved","color":"blue"},{"id":"gmail","name":"Gmail","color":"red"},{"id":"telegram","name":"Telegram","color":"green"},{"id":"web","name":"Web","color":"gray"},{"id":"mcp","name":"AI chat","color":"purple"}]',
     ARRAY['capture'], 2)
  ON CONFLICT (workspace_id, key) DO NOTHING;
$$;
REVOKE ALL ON FUNCTION public.add_default_fields(uuid) FROM PUBLIC, anon, authenticated;

-- Existing workspaces: the Source field, and the new Kind options the user does not have yet.
SELECT public.add_default_fields(id) FROM public.workspaces;
UPDATE public.fields f
SET options = f.options || (
  SELECT coalesce(jsonb_agg(o), '[]'::jsonb)
  FROM jsonb_array_elements('[{"id":"job","name":"Job","color":"orange"},{"id":"event","name":"Event","color":"pink"},{"id":"grant","name":"Call / grant","color":"red"},{"id":"research","name":"Research","color":"gray"}]'::jsonb) o
  WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(f.options) e WHERE e->>'id' = o->>'id')
)
WHERE f.key = 'kind' AND f.kind = 'select';

-- Captures made before today get their Source from item_sources.
UPDATE public.items i
SET props = i.props || jsonb_build_object('source', s.source)
FROM public.item_sources s
WHERE s.item_id = i.id AND i.type = 'capture' AND NOT (i.props ? 'source')
  AND s.source IN ('linkedin', 'linkedin_job', 'linkedin_message', 'instagram', 'facebook', 'gmail', 'telegram', 'web', 'mcp');

-- The Inbox table: Source as the first column.
UPDATE public.views
SET config = jsonb_set(config, '{fields}', '["props.source"]'::jsonb || coalesce(config->'fields', '[]'::jsonb))
WHERE page = 'tasks' AND name = 'Inbox' AND NOT (coalesce(config->'fields', '[]'::jsonb) ? 'props.source');
