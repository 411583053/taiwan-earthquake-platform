set encoding utf8
set datafile separator comma
set datafile columnheaders
set terminal pngcairo size 1000,720 enhanced font "Microsoft YaHei,25"
set output "data/processed/monthly_distribution.png"
set title "各月份地震目錄紀錄數" font "Microsoft YaHei,24"
set xlabel "發震月份" font "Microsoft YaHei,32"
set ylabel "目錄紀錄數（筆）" font "Microsoft YaHei,32" offset 2,0
set xtics ("1月" 1, "2月" 2, "3月" 3, "4月" 4, "5月" 5, "6月" 6, "7月" 7, "8月" 8, "9月" 9, "10月" 10, "11月" 11, "12月" 12) rotate by -35 font "Microsoft YaHei,18"
set ytics 2000 font "Microsoft YaHei,20"
set yrange [0:*]
set grid ytics lc rgb "#d7e3e6"
set border lc rgb "#56717d"
set tmargin 4
set bmargin 8
set lmargin 10
set rmargin 4
set key off
set style fill solid 0.78 border rgb "#145369"
set boxwidth 0.72
plot "data/processed/monthly_distribution.csv" using 1:2 with boxes lc rgb "#e09f3e"
