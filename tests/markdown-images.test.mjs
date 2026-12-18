// node --experimental-strip-types --test tests/markdown-images.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { MarkdownProcessor } from '../src/markdown-processor.ts';

const processor = new MarkdownProcessor({ autoConvertLinks: true });
const folder = '/Home/专有云知识库/openstack-swift/swift-object-expand/';
const url = '/home/专有云知识库/openstack-swift/swift-object-expand/my_image.png';

test('两种 Markdown 图片共用上传结果，保留描述和重复引用', () => {
	const path = 'media/扩容手册/My Image.PNG';
	const note = `![](${path})\n![节点 1](./${path})`;
	const { content, images } = processor.processMarkdown(note, 'note.md', folder);
	assert.deepEqual(images, [{ name: 'My Image.PNG', path }]);
	const uploaded = new Map([[path, processor.imageUrl(images[0].name, folder)]]);
	assert.equal(processor.replaceImagePaths(content, uploaded), `![](${url})\n![节点 1](${url})`);
});

test('保留外链、未成功上传的图片和原有双链转换行为', () => {
	const note = [
		'![外链](https://example.org/a.png)', '![](//example.org/a.png)',
		'![内嵌](data:image/png;base64,AA)', '![失败](media/a.png)',
		'![[My Image.PNG]]', '[文档](guide)'
	];
	const { content, images } = processor.processMarkdown(note.join('\n'), 'note.md', folder);
	assert.deepEqual(images.map(i => i.path), ['media/a.png', 'My Image.PNG']);
	assert.equal(processor.replaceImagePaths(content, new Map()),
		[...note.slice(0, 4), `![my_image.png](${url})`, '[文档](/guide)'].join('\n'));
});
