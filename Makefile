SHELL := /bin/bash
.DEFAULT_GOAL := up
.PHONY: verify metrics schedules schedule-install schedule-remove build up check report backup restore rotate compare
verify:
	./verify.sh
metrics: check
	cat .logops/check.prom
schedules:
	@./schedule.sh preview
schedule-install:
	./schedule.sh install
schedule-remove:
	./schedule.sh remove
up:
	./init.sh
	./deploy.sh
build:
	./init.sh
	DOCKER_BUILDKIT=0 COMPOSE_BAKE=false docker compose build web
check:
	./check.sh
report:
	./analyze.sh --log data/logs/access.log --top 10 --out out
backup:
	./ops.sh backup
restore:
	./ops.sh restore
rotate:
	./ops.sh rotate
compare: build
	./ops.sh compare
