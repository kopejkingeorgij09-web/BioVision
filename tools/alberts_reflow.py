"""Rejoin print line wraps in the adaptive Alberts text and its search index."""

import html
import re
from pathlib import Path

COMPARISON = 'adaptive text reflow; original PDF text checked exactly'
SCOPE = (
    'Exact text-layer roundtrip on every PDF page. Adaptive text rejoins print wraps '
    'and places floating section numbers before their headings. Gaps in the source are marked. Every source line '
    'is accounted for by native text or an original-page graphic crop.'
)
END = re.compile(r'([\w−-]+)([-\u00ad])[^\S\n]*$')
START = re.compile(r'^[^\S\n]*([\w−-]+)')
END_MARKUP = r'(?=(?:[^\S\n]|</\w+>)*$)'
START_MARKUP = re.compile(r'^(?:[^\S\n]|<[^>]+>)*')


def read_rules():
    keep, skip, gaps, links = set(), set(), set(), {}
    for line in Path(__file__).with_name('alberts-wraps.txt').read_text().splitlines():
        if line.startswith('#') or not line:
            continue
        action, *fields = line.split()
        if action == 'keep':
            keep.add(fields[0])
        elif action == 'skip':
            skip.add(fields[0])
        elif action == 'gap':
            gaps.add(fields[0])
        else:
            right, token = fields
            links[action] = (right, token)
    return keep, skip, gaps, links


KEEP, SKIP, GAPS, CONTINUATIONS = read_rules()


def strip_leading_markup(line):
    leading = START_MARKUP.match(line)
    tags = ''.join(re.findall(r'<[^>]+>', leading[0]))
    return tags + line[leading.end():]


def reflow_lines(lines, rich):
    output = []
    for i, line in enumerate(lines):
        current = rich[i] if rich is not None else line
        left = END.search(line)
        right = START.match(lines[i + 1]) if i + 1 < len(lines) else None
        if left and right:
            token = f'{left[1]}-{right[1]}'.lower()
            if token not in SKIP:
                mark = '-' if left[2] == '-' and token in KEEP else ''
                output.append(re.sub(r'[-\u00ad][^\S\n]*' + END_MARKUP, mark, current))
                if rich is not None:
                    rich[i + 1] = strip_leading_markup(rich[i + 1])
                lines[i + 1] = lines[i + 1].lstrip()
                continue
        output.append(current + '\n')
    return ''.join(output).replace('\u00ad', '')


def reflow_chapter(chapter, with_markup=True):
    """Update a chapter read from the exact PDF extraction before writing JSON."""
    entries, locations = [], {}
    for topic in chapter['topics']:
        title = topic.get('sourceTitle')
        blocks = ([title] if title else []) + [b for b in topic['blocks'] if b['kind'] != 'figure']
        for block in blocks:
            lines = block['text'].split('\n')[:-1]
            rich = block['html'].split('\n')[:-1] if with_markup else None
            if rich is not None and len(lines) != len(rich):
                raise ValueError(f'Text and HTML line counts differ: {block["source"]}')
            section_line = None
            if block is title and 'number' in topic:
                for i, line in enumerate(lines):
                    if line.strip().rstrip('.') == topic['number']:
                        section_line = i
                        break
            source = block['source']
            for i, line_number in enumerate(source['lines']):
                locations[f'{source["page"]}:{source["block"]}:{line_number}'] = (lines, rich, i)
            entries.append((topic if block is title else None, block, lines, rich, section_line))

    for key in GAPS & locations.keys():
        lines, rich, i = locations[key]
        match = END.search(lines[i])
        if not match:
            raise ValueError(f'Expected a broken line at {key}')
        lines[i] = lines[i][:match.start(2)] + '…'
        if rich is not None:
            rich[i] = re.sub(r'-[^\S\n]*' + END_MARKUP, '…', rich[i])

    for left_key, (right_key, token) in CONTINUATIONS.items():
        if left_key not in locations and right_key not in locations:
            continue
        left, left_rich, i = locations[left_key]
        right, right_rich, j = locations[right_key]
        match = END.search(left[i])
        start = START.match(right[j])
        if not match or not start or f'{match[1]}-{start[1]}' != token:
            raise ValueError(f'Source wrap changed: {left_key} → {right_key}')
        prefix = match[1] + ('-' if match[2] == '-' and token.lower() in KEEP else '')
        left[i] = left[i][:match.start()]
        right[j] = prefix + right[j].lstrip()
        if with_markup:
            left_rich[i], count = re.subn(re.escape(html.escape(match[1])) + r'[-\u00ad][^\S\n]*'
                                          + END_MARKUP, '', left_rich[i])
            if count != 1:
                raise ValueError(f'Markup across source wrap changed: {left_key}')
            right_rich[j] = html.escape(prefix) + strip_leading_markup(right_rich[j])

    for topic, block, lines, rich, section_line in entries:
        number = '' if section_line is None else lines.pop(section_line) + '\n'
        number_html = '' if rich is None or section_line is None else rich.pop(section_line) + '\n'
        block['text'] = number + reflow_lines(lines[:], None)
        if rich is not None:
            block['html'] = number_html + reflow_lines(lines[:], rich)
        if topic is not None and section_line is not None:
            topic['title'] = ' '.join(block['text'][len(number):].split())


def search_entries(chapters):
    return [
        {'id': topic['id'], 'title': topic['title'], 'chapter': topic['chapter'], 'page': topic['page'],
         'text': ' '.join(block.get('text', '') for block in topic['blocks'])}
        for chapter in chapters
        for topic in chapter['topics']
    ]
