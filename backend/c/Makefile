CC ?= gcc
CFLAGS ?= -O2 -Wall -Wextra -std=c11
LDFLAGS ?= -lm

all: clash_engine

clash_engine: clash_engine.c
	$(CC) $(CFLAGS) -o clash_engine clash_engine.c $(LDFLAGS)

test: clash_engine
	./clash_engine --version
	./clash_engine < sample_input.json

clean:
	rm -f clash_engine

.PHONY: all test clean
