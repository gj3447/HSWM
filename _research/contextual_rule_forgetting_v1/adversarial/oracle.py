"""독립 채점기. JavaScript 판정기와 분기식을 공유하지 않는다."""
import datetime
import json
import sys


def feb29(year):
    try:
        datetime.date(year, 2, 29)
    except ValueError:
        return "0"
    return "1"


if __name__ == "__main__":
    print(json.dumps({arg: feb29(int(arg)) for arg in sys.argv[1:]}))
