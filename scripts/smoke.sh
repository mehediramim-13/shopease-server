#!/usr/bin/env bash
set -e
BASE="${BASE:-http://localhost:5000/api}"
echo "Health:"; curl -s $BASE/health; echo
echo "Config:"; curl -s $BASE/config; echo
echo "Categories:"; curl -s $BASE/categories | head -c 200; echo
echo "Products:"; curl -s "$BASE/products?limit=3" | head -c 300; echo
echo "Suggest:"; curl -s "$BASE/products/suggest?q=laptop" | head -c 300; echo
echo "Filters:"; curl -s "$BASE/products/filters" | head -c 300; echo
echo "Done."
