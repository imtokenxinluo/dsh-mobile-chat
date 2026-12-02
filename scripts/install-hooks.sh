#!/bin/sh
# 提交前自动扫描凭据；命中就中止提交。
# 安装：在仓库根目录执行
#   printf '#!/bin/sh\nnode scripts/check-secrets.mjs --staged\n' > .git/hooks/pre-commit
#   chmod +x .git/hooks/pre-commit

node scripts/check-secrets.mjs --staged
