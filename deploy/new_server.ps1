# 换新服务器时在本机运行，一步完成：写 remote.env、配免密登录、上传代码和本机视觉模型文件、上传 .env、运行 setup.sh、启动并冒烟测试。
#
# 用法（PowerShell，项目根目录）：
#   .\deploy\new_server.ps1 -ServerHost connect.xxx.seetacloud.com -Port 12345
#
# 过程中会要求输入一次服务器密码（仅用于安装公钥）。
param(
    [Parameter(Mandatory = $true)][string]$ServerHost,
    [Parameter(Mandatory = $true)][int]$Port,
    [string]$User = "root",
    [string]$RemoteDir = "/root/autodl-tmp/bobo",
    [switch]$SkipSetup
)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
$target = "$User@$ServerHost"
$ssh = @("-p", $Port, "-o", "StrictHostKeyChecking=accept-new")

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }

Step "1/7 写入 remote.env"
@("BOBO_SSH_HOST=$ServerHost", "BOBO_SSH_PORT=$Port", "BOBO_SSH_USER=$User") | Set-Content remote.env -Encoding ascii

Step "2/7 配置免密登录（需要输入一次服务器密码）"
if (-not (Test-Path "$HOME\.ssh\id_ed25519")) { ssh-keygen -t ed25519 -N '""' -f "$HOME\.ssh\id_ed25519" -q }
# 旧服务器的指纹可能占用同一个主机名，先清掉
ssh-keygen -R "[$ServerHost]:$Port" 2>$null | Out-Null
Get-Content "$HOME\.ssh\id_ed25519.pub" -Raw | ssh @ssh $target "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
ssh @ssh -o BatchMode=yes $target "echo 免密登录成功; nvidia-smi --query-gpu=name,memory.total --format=csv,noheader; df -h /root/autodl-tmp | tail -n 1"

Step "3/7 打包并上传代码"
$archive = Join-Path $env:TEMP "bobo-src.tar.gz"
tar --exclude=.git --exclude=.models --exclude=.venv --exclude=__pycache__ --exclude=.pytest_cache --exclude=.claude `
    --exclude=node_modules --exclude=autoDL.txt --exclude=remote.env --exclude=bobo.log --exclude=tests/browser/screenshots `
    -czf $archive .
scp -o BatchMode=yes -P $Port $archive "${target}:/root/autodl-tmp/bobo-src.tar.gz"
ssh @ssh -o BatchMode=yes $target "mkdir -p $RemoteDir && tar -xzf /root/autodl-tmp/bobo-src.tar.gz -C $RemoteDir && rm /root/autodl-tmp/bobo-src.tar.gz && sed -i 's/\r$//' $RemoteDir/deploy/*.sh && chmod +x $RemoteDir/deploy/*.sh"
Remove-Item $archive -Force

Step "4/7 上传视觉模型文件（服务器连不上 Google，必须从本机传）"
if (Test-Path ".models\vision") {
    ssh @ssh -o BatchMode=yes $target "mkdir -p $RemoteDir/.models/vision"
    scp -o BatchMode=yes -P $Port .models\vision\hand_landmarker.task .models\vision\efficientdet_lite2.tflite .models\vision\yunet.onnx "${target}:$RemoteDir/.models/vision/"
} else {
    Write-Warning ".models\vision 不存在，MediaPipe 计数功能将不可用。请先按 README 下载这三个文件。"
}

Step "5/7 上传 DeepSeek 配置"
$envFile = @(".env", "..\desk_senti_robot\.env") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($envFile) {
    scp -o BatchMode=yes -P $Port $envFile "${target}:$RemoteDir/.env"
    ssh @ssh -o BatchMode=yes $target "chmod 600 $RemoteDir/.env"
} else {
    Write-Warning "没有找到 .env，请手动把 DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL 写到服务器的 $RemoteDir/.env，否则只有本地关键词回复。"
}

if ($SkipSetup) { Write-Host "已跳过安装。之后在服务器上运行 bash $RemoteDir/deploy/setup.sh"; exit 0 }

Step "6/7 安装环境并下载模型（约 30～40 分钟；hf-mirror 报 502 时重新运行本脚本并加 -SkipSetup 之外的参数即可续传）"
ssh @ssh -o BatchMode=yes -o ServerAliveInterval=30 $target "cd $RemoteDir && bash deploy/setup.sh"

Step "7/7 启动并冒烟测试"
ssh @ssh -o BatchMode=yes -o ServerAliveInterval=30 $target "cd $RemoteDir && bash deploy/smoke.sh"

Write-Host "`n完成。双击 Bobo.cmd 即可使用。" -ForegroundColor Green
