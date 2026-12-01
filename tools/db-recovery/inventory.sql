SELECT json_build_object(
 'tables', (SELECT coalesce(json_agg(table_name ORDER BY table_name),'[]') FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'),
 'columns', (SELECT coalesce(json_agg(json_build_array(table_name,column_name,udt_name,is_nullable,column_default) ORDER BY table_name,ordinal_position),'[]') FROM information_schema.columns WHERE table_schema='public'),
 'enums', (SELECT coalesce(json_agg(json_build_array(t.typname,e.enumlabel) ORDER BY t.typname,e.enumsortorder),'[]') FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid JOIN pg_namespace n ON t.typnamespace=n.oid WHERE n.nspname='public'),
 'indexes', (SELECT coalesce(json_agg(json_build_array(tablename,indexname,indexdef) ORDER BY tablename,indexname),'[]') FROM pg_indexes WHERE schemaname='public'),
 'foreignKeys', (SELECT coalesce(json_agg(json_build_array(c.conname,pg_get_constraintdef(c.oid)) ORDER BY c.conname),'[]') FROM pg_constraint c JOIN pg_namespace n ON c.connamespace=n.oid WHERE c.contype='f' AND n.nspname='public'),
 'sequences', (SELECT coalesce(json_agg(json_build_array(sequencename,last_value) ORDER BY sequencename),'[]') FROM pg_sequences WHERE schemaname='public')
);
