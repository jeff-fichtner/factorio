# Plays on for a number of real seconds and says how things stand: bash play/go.sh <seconds> <technologies> [extra json] [stages]
timeout 110 node play/main.ts "$1" "$2" "${3:-{\}}" ${4:+"$4"} 2>&1 | grep -v "^ *at" | cut -c1-260
node play/near.ts 10 30 90 | cut -c1-400
node play/tool.ts state | tr -d '\n ' | grep -o '"research.\{70\}\|"evolution.\{8\}\|"deaths":[0-9]*' | tr '\n' ' '
