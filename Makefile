a2vera:
	node scripts/build-web.mjs --profile a2vera

web: a2vera

a2:
	node scripts/build-web.mjs --profile a2

custom:
	node scripts/build-web.mjs --profile custom

generic: custom

test-web:
	node scripts/test-web.mjs

test-generic:
	node scripts/test-generic.mjs

test-a2:
	node scripts/test-a2.mjs

test-packager:
	node scripts/test-packager.mjs

test-package-runtime:
	node scripts/test-package-runtime.mjs

packager-templates:
	node scripts/packager-templates.mjs

.PHONY: web a2vera a2 custom generic test-web test-generic test-a2 test-packager test-package-runtime packager-templates
