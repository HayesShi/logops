-- Invoked by index.sh in the transaction that populated pg_temp.log_sample.
ANALYZE pg_temp.log_sample;
CREATE TEMP TABLE experiment AS
SELECT :'code'::integer AS code, nullif(:'hh', 'all')::integer AS hh,
       (SELECT count(*) FROM pg_temp.log_sample) AS total,
       NULL::text AS query, NULL::numeric AS build_ms, NULL::bigint AS index_bytes;
CREATE TEMP TABLE readings (stage int, attempt int, ms numeric, raw jsonb);
DO $test$
DECLARE
    spec record;
    query_text text;
    doc jsonb;
    started timestamptz;
    original int[];
    matches int[];
BEGIN
    SELECT * INTO spec FROM pg_temp.experiment;
    IF spec.total = 0 THEN
        RAISE EXCEPTION '没有可分析的有效日志';
    END IF;
    query_text := format('SELECT line_no FROM log_sample WHERE status = %s', spec.code);
    IF spec.hh IS NOT NULL THEN
        query_text := query_text || format(' AND hh = %s', spec.hh);
    END IF;
    UPDATE pg_temp.experiment SET query = query_text;
    FOR phase IN 0..1 LOOP
        IF phase = 1 THEN
            started := clock_timestamp();
            CREATE INDEX status_hour_idx ON pg_temp.log_sample (status, hh);
            UPDATE pg_temp.experiment
               SET build_ms = round(extract(epoch FROM clock_timestamp()-started)*1000, 3),
                   index_bytes = pg_relation_size('pg_temp.status_hour_idx');
        END IF;
        -- Match actual source line IDs. A coincidental equal row count is insufficient.
        EXECUTE 'SELECT ARRAY('||query_text||' ORDER BY line_no)' INTO matches;
        IF phase = 0 THEN
            original := matches;
        ELSIF original IS DISTINCT FROM matches THEN
            RAISE EXCEPTION '两次查询匹配的日志行不同';
        END IF;
        -- Discard one warmup on each side. No plan is forced.
        FOR attempt_no IN 0..3 LOOP
            EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON) '||query_text INTO doc;
            IF (doc #>> '{0,Plan,Actual Rows}')::int <> cardinality(original) THEN
                RAISE EXCEPTION '执行计划的返回行数与核对结果不一致';
            END IF;
            IF attempt_no > 0 THEN
                INSERT INTO pg_temp.readings
                VALUES (phase, attempt_no, (doc->0->>'Execution Time')::numeric, doc->0);
            END IF;
        END LOOP;
    END LOOP;
END
$test$;

-- Report counters from the actual median run, including any index child nodes
-- exactly once. Root buffer counters are already cumulative.
CREATE TEMP VIEW median_runs AS
WITH ranked AS (
    SELECT *, row_number() OVER (PARTITION BY stage ORDER BY ms, attempt) AS pos,
           raw->'Plan' AS plan FROM pg_temp.readings
)
SELECT stage, ms, plan->>'Node Type' AS scan,
       (plan->>'Actual Rows')::int AS hits,
       COALESCE((plan->>'Local Hit Blocks')::int, 0) +
       COALESCE((plan->>'Local Read Blocks')::int, 0) AS blocks,
       (SELECT jsonb_agg(r.ms ORDER BY r.attempt) FROM pg_temp.readings r WHERE r.stage=ranked.stage) AS times,
       raw
FROM ranked WHERE pos=2;

\if :as_json
SELECT to_jsonb(e) || jsonb_build_object('same_rows',true,
       'runs',(SELECT jsonb_agg(to_jsonb(m) ORDER BY stage) FROM pg_temp.median_runs m))
FROM pg_temp.experiment e;
\else
SELECT format('临时样本 %s 条，所有日期合并。每组预热 1 次，取 3 次查询的中位数。', total) || chr(10) ||
       query FROM pg_temp.experiment;
SELECT format('%s  %s   %s ms   缓冲块访问 %s 次  %s',
              CASE stage WHEN 0 THEN '建索引前' ELSE '建索引后' END,
              scan, ms, blocks, repeat('#', round(26 * blocks::numeric / greatest(max(blocks) OVER (),1))::int))
FROM pg_temp.median_runs ORDER BY stage;
SELECT format('两次均命中 %s 条，逐行核对一致。建索引用时 %s ms，占 %s。',
              hits, build_ms, pg_size_pretty(index_bytes))
FROM pg_temp.experiment CROSS JOIN pg_temp.median_runs WHERE stage=1;
\endif
ROLLBACK;
