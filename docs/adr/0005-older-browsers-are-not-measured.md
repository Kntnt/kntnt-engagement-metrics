# Older browsers are not measured

2.0.0 supports browsers released in about the last two years. It needs ES2022 and `Intl.Segmenter`, and uses `scrollend`, with a fallback for Safari before 26.2. In an older browser it measures nothing and raises no error.

A simplified fallback measurement was rejected. Numbers from two methods mixed in the same reports are harder to interpret than a known gap. The analytics tool still counts the visit itself, so the only thing missing is the reading data for a small share of visits.
